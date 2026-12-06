import { Injectable } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import matter from 'gray-matter';
import { SkillSyncService } from '../skill-sync.service';
import type { DocumentTypeHint } from '../skill-router.service';

export interface CbseBlueprintSection {
  id: string;
  name: string;
  count?: number;
  marksEach?: number;
  items?: Array<{ marks: number; hasOr?: boolean; caseBased?: boolean }>;
  total: number;
  minOr?: number;
}

export interface CbseBlueprintPreset {
  defaultTotalMarks: number;
  defaultDuration: string;
  blueprints: Record<
    string,
    {
      duration: string;
      sections: CbseBlueprintSection[];
    }
  >;
}

/**
 * Loads modular skill assets from disk (`layouts/<layout>.md`, `rules/*.md`,
 * `tokens/*.json`, `types/<docType>.md`, `presets/*.json`) so prompts stay
 * small, exact-matched, and deterministic.
 */
@Injectable()
export class SkillLoaderService {
  constructor(private readonly syncService: SkillSyncService) {}

  private stripFrontmatter(raw: string): string {
    try {
      return matter(raw).content.trim();
    } catch {
      return raw.trim();
    }
  }

  /** Loads `skills/<skillId>/tokens/default.json` and compiles it to a CSS `:root` block. */
  loadTokensCss(skillId: string): string {
    const tokensPath = path.join(
      this.syncService.skillsDir,
      skillId,
      'tokens',
      'default.json',
    );
    if (!fs.existsSync(tokensPath)) return '';
    try {
      const vars = JSON.parse(fs.readFileSync(tokensPath, 'utf8')) as Record<
        string,
        string
      >;
      const lines = Object.entries(vars).map(([k, v]) => `  ${k}: ${v};`);
      return `:root {\n${lines.join('\n')}\n}`;
    } catch {
      return '';
    }
  }

  /** Exact lookup of `skills/<skillId>/layouts/<layout>.md` by plan layout enum. */
  loadLayoutPattern(skillId: string, layout: string): string {
    const safeLayout = layout.replace(/[^a-z0-9_-]/gi, '');
    const layoutPath = path.join(
      this.syncService.skillsDir,
      skillId,
      'layouts',
      `${safeLayout}.md`,
    );
    if (!fs.existsSync(layoutPath)) return '';
    return this.stripFrontmatter(fs.readFileSync(layoutPath, 'utf8'));
  }

  /** Loads `skills/<skillId>/rules/*.md` capped to ~1,500 tokens (~6,000 chars). */
  loadRules(skillId: string, maxChars = 4800): string {
    const rulesDir = path.join(this.syncService.skillsDir, skillId, 'rules');
    if (!fs.existsSync(rulesDir)) return '';
    const files = fs
      .readdirSync(rulesDir)
      .filter((f) => f.endsWith('.md'))
      .sort();
    const parts: string[] = [];
    let used = 0;
    for (const file of files) {
      const text = this.stripFrontmatter(
        fs.readFileSync(path.join(rulesDir, file), 'utf8'),
      );
      if (!text) continue;
      if (used + text.length > maxChars) break;
      parts.push(text);
      used += text.length;
    }
    return parts.join('\n\n');
  }

  /** Loads a concise 3-6 line type hint from `skills/document/types/<type>.md`. */
  loadDocumentTypeHint(docType?: DocumentTypeHint): string {
    if (!docType) return '';
    const hintPath = path.join(
      this.syncService.skillsDir,
      'document',
      'types',
      `${docType}.md`,
    );
    if (!fs.existsSync(hintPath)) return '';
    return this.stripFrontmatter(fs.readFileSync(hintPath, 'utf8'));
  }

  /** Loads a JSON preset from `skills/<skillId>/presets/<name>.json`. */
  loadPreset<T = unknown>(skillId: string, presetName: string): T | null {
    const safeName = presetName.replace(/[^a-z0-9_-]/gi, '');
    const presetPath = path.join(
      this.syncService.skillsDir,
      skillId,
      'presets',
      `${safeName}.json`,
    );
    if (!fs.existsSync(presetPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(presetPath, 'utf8')) as T;
    } catch {
      return null;
    }
  }
}
