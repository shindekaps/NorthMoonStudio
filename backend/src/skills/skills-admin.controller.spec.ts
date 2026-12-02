import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SkillParser } from './skill.parser';
import { SkillSyncService } from './skill-sync.service';
import type { SkillVectorService } from './skill-vector.service';
import { SkillsAdminController } from './skills-admin.controller';

describe('SkillsAdminController', () => {
  let tempDir: string;
  let origSkillsDir: string | undefined;
  let controller: SkillsAdminController;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-admin-test-'));
    origSkillsDir = process.env.SKILLS_DIR;
    process.env.SKILLS_DIR = tempDir;

    const mockVector = {
      ensureCollection: vi.fn().mockResolvedValue({ droppedForModelChange: false }),
      listSkills: vi.fn().mockResolvedValue([]),
      upsertSkill: vi.fn().mockResolvedValue(undefined),
      deleteSkill: vi.fn().mockResolvedValue(undefined),
      findSimilarSkill: vi.fn().mockResolvedValue(null),
    };

    const syncService = new SkillSyncService(
      new SkillParser(),
      mockVector as unknown as SkillVectorService,
    );

    controller = new SkillsAdminController(
      new SkillParser(),
      syncService,
      mockVector as unknown as SkillVectorService,
    );
  });

  afterEach(() => {
    if (origSkillsDir === undefined) {
      delete process.env.SKILLS_DIR;
    } else {
      process.env.SKILLS_DIR = origSkillsDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('rejects path traversal and invalid skill IDs', () => {
    expect(() => controller.resolveSafeSkillDir('../etc')).toThrowError(
      BadRequestException,
    );
    expect(() => controller.resolveSafeSkillDir('..\\windows')).toThrowError(
      BadRequestException,
    );
    expect(() => controller.resolveSafeSkillDir('a/b')).toThrowError(
      BadRequestException,
    );
    expect(() => controller.resolveSafeSkillDir('Invalid ID')).toThrowError(
      BadRequestException,
    );
  });

  it('resolves valid skill IDs strictly inside skillsDir', () => {
    const resolved = controller.resolveSafeSkillDir('ux_design_doc');
    expect(resolved).toBe(path.join(path.resolve(tempDir), 'ux_design_doc'));
  });
});
