import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import { SkillParser } from './skill.parser';
import { SkillVectorService } from './skill-vector.service';
import type { Skill } from './skills.types';

export interface SyncSummary {
  added: number;
  updated: number;
  removed: number;
  skipped: number;
  invalid: number;
}

@Injectable()
export class SkillSyncService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(SkillSyncService.name);
  private readonly cache = new Map<string, Skill>();
  private watcher: FSWatcher | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private syncLock: Promise<SyncSummary> | null = null;

  readonly skillsDir: string;
  readonly templatesDir: string;

  constructor(
    private readonly parser: SkillParser,
    private readonly vectorService: SkillVectorService,
  ) {
    this.skillsDir = this.resolveDir(process.env.SKILLS_DIR, 'skills');
    this.templatesDir = this.resolveDir(process.env.TEMPLATES_DIR, 'templates');
  }

  private resolveDir(envPath: string | undefined, fallbackFolder: string): string {
    if (envPath) {
      return path.resolve(process.cwd(), envPath);
    }
    const direct = path.resolve(process.cwd(), fallbackFolder);
    if (fs.existsSync(direct)) return direct;
    const nested = path.resolve(process.cwd(), 'backend', fallbackFolder);
    if (fs.existsSync(nested)) return nested;
    return direct;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!fs.existsSync(this.skillsDir)) {
      fs.mkdirSync(this.skillsDir, { recursive: true });
    }
    await this.syncAll();
    this.startWatcher();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }

  private startWatcher(): void {
    this.watcher = chokidar.watch(this.skillsDir, {
      ignoreInitial: true,
      depth: 2,
    });

    const scheduleSync = () => {
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        void this.syncAll().catch((err) => {
          this.logger.error('Scheduled skill sync failed', err);
        });
      }, 1000);
    };

    this.watcher.on('add', scheduleSync);
    this.watcher.on('change', scheduleSync);
    this.watcher.on('unlink', scheduleSync);
  }

  async syncAll(): Promise<SyncSummary> {
    if (this.syncLock) {
      return this.syncLock;
    }

    this.syncLock = this.runSync().finally(() => {
      this.syncLock = null;
    });
    return this.syncLock;
  }

  private async runSync(): Promise<SyncSummary> {
    const summary: SyncSummary = {
      added: 0,
      updated: 0,
      removed: 0,
      skipped: 0,
      invalid: 0,
    };

    await this.vectorService.ensureCollection();

    const diskSkills = new Map<string, Skill>();
    if (fs.existsSync(this.skillsDir)) {
      const entries = fs.readdirSync(this.skillsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const skillFile = path.join(this.skillsDir, entry.name, 'SKILL.md');
        if (!fs.existsSync(skillFile)) continue;

        try {
          const raw = fs.readFileSync(skillFile, 'utf8');
          const skill = this.parser.parse(raw, {
            folderName: entry.name,
            templatesDir: fs.existsSync(this.templatesDir)
              ? this.templatesDir
              : undefined,
          });
          diskSkills.set(skill.id, skill);
        } catch (err) {
          summary.invalid++;
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.warn(`Skipping invalid skill "${entry.name}": ${msg}`);
        }
      }
    }

    // Update in-memory cache
    this.cache.clear();
    for (const [id, skill] of diskSkills) {
      this.cache.set(id, skill);
    }

    const indexed = await this.vectorService.listSkills();
    const indexedMap = new Map(indexed.map((item) => [item.id, item.hash]));

    for (const [id, skill] of diskSkills) {
      const existingHash = indexedMap.get(id);
      if (!existingHash) {
        await this.vectorService.upsertSkill(skill);
        summary.added++;
      } else if (existingHash !== skill.hash) {
        await this.vectorService.upsertSkill(skill);
        summary.updated++;
      } else {
        summary.skipped++;
      }
    }

    for (const id of indexedMap.keys()) {
      if (!diskSkills.has(id)) {
        await this.vectorService.deleteSkill(id);
        summary.removed++;
      }
    }

    this.logger.log(
      `Skill sync complete: added=${summary.added}, updated=${summary.updated}, removed=${summary.removed}, skipped=${summary.skipped}, invalid=${summary.invalid}`,
    );

    return summary;
  }

  getSkill(id: string): Skill | undefined {
    return this.cache.get(id);
  }

  getAllSkills(): Skill[] {
    return Array.from(this.cache.values());
  }

  getEnabledSkills(): Skill[] {
    return Array.from(this.cache.values()).filter((s) => s.enabled);
  }
}
