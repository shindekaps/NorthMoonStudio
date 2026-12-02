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

@Injectable()
export class SkillVectorService implements OnModuleInit {
  private readonly logger = new Logger(SkillVectorService.name);
  private db: lancedb.Connection | null = null;
  private readonly tableName = process.env.SKILLS_COLLECTION || 'skills';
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
    if (sample.length > 0 && sample[0].embed_model !== this.embedModel) {
      this.logger.warn(
        `Embedding model changed (${String(sample[0].embed_model)} -> ${this.embedModel}); dropping ${this.tableName} table for full re-sync`,
      );
      await this.db.dropTable(this.tableName);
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
  }

  async deleteSkill(skillId: string): Promise<void> {
    const table = await this.getTable();
    if (!table) return;

    const safeId = skillId.replace(/'/g, "''");
    await this.withRetry(
      () => table.delete(`skill_id = '${safeId}'`),
      `deleteSkill(${skillId})`,
    );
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
