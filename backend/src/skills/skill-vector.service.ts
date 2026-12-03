import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as lancedb from '@lancedb/lancedb';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { OllamaService } from '../ollama/ollama.service';
import { MODEL_ROLES } from '../ollama/model-roles.config';
import type { Skill } from './skills.types';

export interface SkillVectorRecord {
  [key: string]: unknown;
  id: string;
  skill_id: string;
  hash: string;
  name: string;
  description: string;
  output_type: string;
  post_action: string;
  template: string;
  model: string;
  multi_step: boolean;
  enabled: boolean;
  version: number;
  source: 'description' | 'example';
  embed_model: string;
  vector: number[];
}

export interface IndexedSkillSummary {
  id: string;
  hash: string;
}

export interface SkillSearchResult {
  skillId: string;
  score: number;
  name: string;
  description: string;
}

export interface SkillSectionChunk {
  id: string;
  skillId: string;
  sectionTitle: string;
  content: string;
  score: number;
}

export interface SkillSectionSearchResult {
  chunks: SkillSectionChunk[];
  totalChars: number;
  estimatedTokens: number;
}

const CHARS_PER_TOKEN_ESTIMATE = 4;

/** Splits markdown into `## ` section blocks so each section can be embedded independently. */
export function splitMarkdownSections(
  markdown: string,
): Array<{ title: string; content: string }> {
  const lines = (markdown || '').split(/\r?\n/);
  const sections: Array<{ title: string; content: string }> = [];
  let currentTitle = 'Overview';
  let buffer: string[] = [];

  for (const line of lines) {
    const headingMatch = /^##\s+(.+)$/.exec(line);
    if (headingMatch) {
      const body = buffer.join('\n').trim();
      if (body) {
        sections.push({ title: currentTitle, content: body });
      }
      currentTitle = headingMatch[1].trim();
      buffer = [line];
    } else {
      buffer.push(line);
    }
  }
  const tail = buffer.join('\n').trim();
  if (tail) {
    sections.push({ title: currentTitle, content: tail });
  }
  return sections;
}

@Injectable()
export class SkillVectorService implements OnModuleInit {
  private readonly logger = new Logger(SkillVectorService.name);
  private db: lancedb.Connection | null = null;
  private readonly tableName = process.env.SKILLS_COLLECTION || 'skills';
  private readonly sectionsTableName =
    process.env.SKILL_SECTIONS_COLLECTION || 'skill_sections';
  private readonly embedModel = MODEL_ROLES.embed;
  private readonly lancePath = path.resolve(process.cwd(), 'data', 'lancedb');

  constructor(private readonly ollamaService: OllamaService) {}

  async onModuleInit(): Promise<void> {
    if (!fs.existsSync(this.lancePath)) {
      fs.mkdirSync(this.lancePath, { recursive: true });
    }
    this.db = await lancedb.connect(this.lancePath);
    this.logger.log(
      `SkillVectorService connected to LanceDB at ${this.lancePath} (table: ${this.tableName})`,
    );
  }

  private async getTable(): Promise<lancedb.Table | null> {
    if (!this.db) return null;
    const names = await this.db.tableNames();
    if (names.includes(this.tableName)) {
      return this.db.openTable(this.tableName);
    }
    return null;
  }

  private async withRetry<T>(
    fn: () => Promise<T>,
    label: string,
    attempts = 3,
  ): Promise<T> {
    let lastErr: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        const delayMs = 200 * 2 ** i;
        this.logger.warn(
          `${label} failed (attempt ${i + 1}/${attempts}), retrying in ${delayMs}ms`,
        );
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    throw lastErr;
  }

  private async embedText(text: string): Promise<number[]> {
    return this.withRetry(
      () => this.ollamaService.generateEmbedding(text, this.embedModel),
      `embed(${this.embedModel})`,
    );
  }

  /**
   * Checks if the existing `skills` table was indexed with a different `EMBED_MODEL`.
   * If so, drops the table and returns `true` so the caller can trigger a full sync.
   */
  async ensureCollection(): Promise<{ droppedForModelChange: boolean }> {
    if (!this.db) return { droppedForModelChange: false };
    const table = await this.getTable();
    if (!table) return { droppedForModelChange: false };

    const sample = await table.query().limit(1).toArray();
    if (table && sample.length > 0 && sample[0].embed_model !== this.embedModel) {
      this.logger.warn(
        `Embedding model changed (${String(sample[0].embed_model)} -> ${this.embedModel}); dropping ${this.tableName} table for full re-sync`,
      );
      await this.db.dropTable(this.tableName);
      const names = await this.db.tableNames();
      if (names.includes(this.sectionsTableName)) {
        await this.db.dropTable(this.sectionsTableName);
      }
      return { droppedForModelChange: true };
    }

    return { droppedForModelChange: false };
  }

  async listSkills(): Promise<IndexedSkillSummary[]> {
    const table = await this.getTable();
    if (!table) return [];

    const rows = await table
      .query()
      .select(['skill_id', 'hash'])
      .toArray();

    const byId = new Map<string, string>();
    for (const row of rows) {
      const id = String(row.skill_id);
      if (!byId.has(id)) {
        byId.set(id, String(row.hash));
      }
    }

    return Array.from(byId.entries()).map(([id, hash]) => ({ id, hash }));
  }

  async upsertSkill(skill: Skill): Promise<void> {
    if (!this.db) return;

    await this.deleteSkill(skill.id);

    const texts: Array<{ text: string; source: 'description' | 'example' }> = [
      { text: skill.description, source: 'description' },
      ...skill.examples.map((ex) => ({
        text: ex,
        source: 'example' as const,
      })),
    ];

    const records: SkillVectorRecord[] = [];
    for (let i = 0; i < texts.length; i++) {
      const { text, source } = texts[i];
      const vector = await this.embedText(text);
      records.push({
        id: `${skill.id}::${i}`,
        skill_id: skill.id,
        hash: skill.hash,
        name: skill.name,
        description: skill.description,
        output_type: skill.output_type,
        post_action: skill.post_action,
        template: skill.template ?? '',
        model: skill.model ?? '',
        multi_step: skill.multi_step,
        enabled: skill.enabled,
        version: skill.version,
        source,
        embed_model: this.embedModel,
        vector,
      });
    }

    if (records.length === 0) return;

    await this.withRetry(async () => {
      const table = await this.getTable();
      if (table) {
        await table.add(records);
      } else {
        await this.db!.createTable(this.tableName, records);
      }
    }, `upsertSkill(${skill.id})`);

    await this.upsertSkillSections(skill);
  }

  private async getSectionsTable(): Promise<lancedb.Table | null> {
    if (!this.db) return null;
    const names = await this.db.tableNames();
    if (names.includes(this.sectionsTableName)) {
      return this.db.openTable(this.sectionsTableName);
    }
    return null;
  }

  /**
   * Indexes `## ` section chunks for a skill into `skill_sections` with `skill_id` metadata
   * so retrieval can filter by parent skill and stay within token caps (Section 7).
   */
  async upsertSkillSections(
    skill: Skill,
    extraBlocks: Array<{ title: string; content: string }> = [],
  ): Promise<void> {
    if (!this.db) return;

    const existingTable = await this.getSectionsTable();
    if (existingTable) {
      const safeId = skill.id.replace(/'/g, "''");
      await this.withRetry(
        () => existingTable.delete(`skill_id = '${safeId}'`),
        `deleteSkillSections(${skill.id})`,
      );
    }

    const sections = [
      ...splitMarkdownSections(skill.prompt),
      ...extraBlocks,
    ].filter((s) => s.content.trim().length > 0);
    if (sections.length === 0) return;

    const sectionRecords: Array<Record<string, unknown>> = [];
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      const vector = await this.embedText(`${skill.name} — ${sec.title}\n${sec.content}`);
      sectionRecords.push({
        id: `${skill.id}::sec::${i}`,
        skill_id: skill.id,
        section_title: sec.title,
        content: sec.content,
        enabled: skill.enabled,
        embed_model: this.embedModel,
        vector,
      });
    }

    await this.withRetry(async () => {
      const secTable = await this.getSectionsTable();
      if (secTable) {
        await secTable.add(sectionRecords);
      } else {
        await this.db!.createTable(this.sectionsTableName, sectionRecords);
      }
    }, `upsertSkillSections(${skill.id})`);
  }

  /**
   * Searches section-level skill chunks with optional `skillId` metadata filter,
   * enforcing a token cap (~1,500 tokens default) and logging injected chunk IDs.
   */
  async searchSections(
    query: string,
    options: { skillId?: string; topK?: number; maxTokens?: number } = {},
  ): Promise<SkillSectionSearchResult> {
    const table = await this.getSectionsTable();
    if (!table) {
      return { chunks: [], totalChars: 0, estimatedTokens: 0 };
    }

    const topK = options.topK ?? 4;
    const maxTokens = options.maxTokens ?? 1500;
    const maxChars = maxTokens * CHARS_PER_TOKEN_ESTIMATE;
    const queryVector = await this.embedText(query);

    let searchBuilder = table
      .vectorSearch(queryVector)
      .distanceType('cosine');

    if (options.skillId) {
      const safeId = options.skillId.replace(/'/g, "''");
      searchBuilder = searchBuilder.where(
        `enabled = true AND skill_id = '${safeId}'`,
      );
    } else {
      searchBuilder = searchBuilder.where('enabled = true');
    }

    const raw = await searchBuilder.limit(Math.max(topK * 2, 6)).toArray();
    const chunks: SkillSectionChunk[] = [];
    let totalChars = 0;

    for (const row of raw) {
      const content = String(row.content || '');
      if (!content) continue;
      if (totalChars + content.length > maxChars && chunks.length > 0) {
        break;
      }
      const trimmedContent =
        content.length > maxChars ? content.slice(0, maxChars) : content;
      const distance = Number(row._distance ?? 1);
      const score = Math.max(0, Math.min(1, 1 - distance));
      chunks.push({
        id: String(row.id),
        skillId: String(row.skill_id),
        sectionTitle: String(row.section_title || ''),
        content: trimmedContent,
        score,
      });
      totalChars += trimmedContent.length;
      if (chunks.length >= topK) break;
    }

    const estimatedTokens = Math.ceil(totalChars / CHARS_PER_TOKEN_ESTIMATE);
    this.logger.log(
      `Injected skill chunks [${chunks.map((c) => c.id).join(', ') || 'none'}] (~${estimatedTokens} tokens)`,
    );

    return { chunks, totalChars, estimatedTokens };
  }

  async deleteSkill(skillId: string): Promise<void> {
    const safeId = skillId.replace(/'/g, "''");
    const table = await this.getTable();
    if (table) {
      await this.withRetry(
        () => table.delete(`skill_id = '${safeId}'`),
        `deleteSkill(${skillId})`,
      );
    }
    const secTable = await this.getSectionsTable();
    if (secTable) {
      await this.withRetry(
        () => secTable.delete(`skill_id = '${safeId}'`),
        `deleteSkillSections(${skillId})`,
      );
    }
  }

  async search(query: string, topK = 5): Promise<SkillSearchResult[]> {
    const table = await this.getTable();
    if (!table) return [];

    const queryVector = await this.embedText(query);
    const raw = await table
      .vectorSearch(queryVector)
      .distanceType('cosine')
      .where('enabled = true')
      .limit(Math.max(topK * 4, 10))
      .toArray();

    const bestBySkill = new Map<string, SkillSearchResult>();
    for (const row of raw) {
      const skillId = String(row.skill_id);
      const distance = Number(row._distance ?? 1);
      const score = Math.max(0, Math.min(1, 1 - distance));

      const existing = bestBySkill.get(skillId);
      if (!existing || score > existing.score) {
        bestBySkill.set(skillId, {
          skillId,
          score,
          name: String(row.name),
          description: String(row.description),
        });
      }
    }

    return Array.from(bestBySkill.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }

  async findSimilarSkill(
    description: string,
    threshold: number,
  ): Promise<{ skillId: string; score: number } | null> {
    const results = await this.search(description, 1);
    if (results.length > 0 && results[0].score >= threshold) {
      return { skillId: results[0].skillId, score: results[0].score };
    }
    return null;
  }
}
