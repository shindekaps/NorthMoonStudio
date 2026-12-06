import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SkillParser } from './skill.parser';
import { SkillSyncService } from './skill-sync.service';
import type { SkillVectorService } from './skill-vector.service';

const makeSkillMd = (id: string, body = 'You are a helpful assistant.') => `---
id: ${id}
name: ${id}
description: Description for ${id}
examples:
  - example for ${id}
output_type: markdown
post_action: none
---
${body}
`;

describe('SkillSyncService', () => {
  let tempDir: string;
  let origSkillsDir: string | undefined;
  let mockVector: {
    ensureCollection: ReturnType<typeof vi.fn>;
    listSkills: ReturnType<typeof vi.fn>;
    upsertSkill: ReturnType<typeof vi.fn>;
    deleteSkill: ReturnType<typeof vi.fn>;
  };
  let syncService: SkillSyncService;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-sync-test-'));
    origSkillsDir = process.env.SKILLS_DIR;
    process.env.SKILLS_DIR = tempDir;

    mockVector = {
      ensureCollection: vi.fn().mockResolvedValue({ droppedForModelChange: false }),
      listSkills: vi.fn().mockResolvedValue([]),
      upsertSkill: vi.fn().mockResolvedValue(undefined),
      deleteSkill: vi.fn().mockResolvedValue(undefined),
    };

    syncService = new SkillSyncService(
      new SkillParser(),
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

  it('adds new skills, updates changed hashes, skips unchanged, removes deleted, and skips invalid', async () => {
    const parser = new SkillParser();

    // 1. skill_add (not in DB)
    fs.mkdirSync(path.join(tempDir, 'skill_add'));
    fs.writeFileSync(
      path.join(tempDir, 'skill_add', 'SKILL.md'),
      makeSkillMd('skill_add'),
    );

    // 2. skill_skip (same hash in DB)
    const skipRaw = makeSkillMd('skill_skip');
    const skipParsed = parser.parse(skipRaw);
    fs.mkdirSync(path.join(tempDir, 'skill_skip'));
    fs.writeFileSync(path.join(tempDir, 'skill_skip', 'SKILL.md'), skipRaw);

    // 3. skill_update (different hash in DB)
    fs.mkdirSync(path.join(tempDir, 'skill_update'));
    fs.writeFileSync(
      path.join(tempDir, 'skill_update', 'SKILL.md'),
      makeSkillMd('skill_update', 'Updated prompt body'),
    );

    // 4. skill_invalid (broken YAML / empty body)
    fs.mkdirSync(path.join(tempDir, 'skill_invalid'));
    fs.writeFileSync(
      path.join(tempDir, 'skill_invalid', 'SKILL.md'),
      '---\nid: skill_invalid\n---\n',
    );

    mockVector.listSkills.mockResolvedValue([
      { id: 'skill_skip', hash: skipParsed.hash },
      { id: 'skill_update', hash: 'old-hash' },
      { id: 'skill_removed', hash: 'some-hash' },
    ]);

    const summary = await syncService.syncAll();

    expect(summary).toEqual({
      added: 1,
      updated: 1,
      removed: 1,
      skipped: 1,
      invalid: 1,
    });

    expect(mockVector.upsertSkill).toHaveBeenCalledTimes(2);
    expect(mockVector.deleteSkill).toHaveBeenCalledWith('skill_removed');
    expect(syncService.getAllSkills().map((s) => s.id).sort()).toEqual([
      'skill_add',
      'skill_skip',
      'skill_update',
    ]);
  });
});
