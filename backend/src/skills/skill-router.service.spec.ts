import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SkillRouterService } from './skill-router.service';
import type { SkillSyncService } from './skill-sync.service';
import type { SkillVectorService } from './skill-vector.service';
import type { OllamaService } from '../ollama/ollama.service';
import type { Skill } from './skills.types';

const makeSkill = (id: string): Skill => ({
  id,
  name: id,
  description: `Description for ${id}`,
  examples: [`example ${id}`],
  output_type: 'markdown',
  post_action: 'none',
  multi_step: false,
  version: 1,
  enabled: true,
  prompt: `Prompt for ${id}`,
  hash: 'hash-' + id,
});

describe('SkillRouterService', () => {
  let mockSync: {
    getEnabledSkills: ReturnType<typeof vi.fn>;
    getSkill: ReturnType<typeof vi.fn>;
  };
  let mockVector: { search: ReturnType<typeof vi.fn> };
  let mockOllama: { complete: ReturnType<typeof vi.fn> };
  let router: SkillRouterService;

  beforeEach(() => {
    const ux = makeSkill('ux_design_doc');
    mockSync = {
      getEnabledSkills: vi.fn().mockReturnValue([ux]),
      getSkill: vi.fn((id: string) => (id === 'ux_design_doc' ? ux : undefined)),
    };
    mockVector = {
      search: vi.fn().mockResolvedValue([]),
    };
    mockOllama = {
      complete: vi.fn(),
    };

    router = new SkillRouterService(
      mockSync as unknown as SkillSyncService,
      mockVector as unknown as SkillVectorService,
      mockOllama as unknown as OllamaService,
    );
  });

  it('returns matched skill when confidence >= threshold', async () => {
    mockOllama.complete.mockResolvedValue(
      JSON.stringify({
        skill_id: 'ux_design_doc',
        confidence: 0.92,
        reason: 'User asked for UX doc',
      }),
    );

    const res = await router.route('design a UX doc for my app');
    expect(res.skillId).toBe('ux_design_doc');
    expect(res.confidence).toBe(0.92);
    expect(res.skill?.id).toBe('ux_design_doc');
  });

  it('falls back to "none" when confidence is below threshold', async () => {
    mockOllama.complete.mockResolvedValue(
      JSON.stringify({
        skill_id: 'ux_design_doc',
        confidence: 0.3,
        reason: 'Weak match',
      }),
    );

    const res = await router.route('hello there');
    expect(res.skillId).toBe('none');
    expect(res.skill).toBeNull();
  });

  it('falls back to "none" on invalid JSON or timeout/error', async () => {
    mockOllama.complete.mockResolvedValue('not valid json');
    const badJson = await router.route('hello');
    expect(badJson.skillId).toBe('none');
    expect(badJson.skill).toBeNull();

    mockOllama.complete.mockRejectedValue(new Error('Request timed out'));
    const timedOut = await router.route('hello');
    expect(timedOut.skillId).toBe('none');
    expect(timedOut.skill).toBeNull();
  });

  it('falls back to "none" when router returns an unknown skill_id', async () => {
    mockOllama.complete.mockResolvedValue(
      JSON.stringify({
        skill_id: 'non_existent_skill',
        confidence: 0.99,
      }),
    );

    const res = await router.route('do something');
    expect(res.skillId).toBe('none');
    expect(res.skill).toBeNull();
  });

  it('routes directly via vector search when cosine score and margin are high', async () => {
    mockVector.search.mockResolvedValue([
      { skillId: 'ux_design_doc', score: 0.85 },
      { skillId: 'other_skill', score: 0.5 },
    ]);

    const res = await router.route('design a UX doc for my app');
    expect(res.skillId).toBe('ux_design_doc');
    expect(res.reason).toBe('vector_direct');
    expect(mockOllama.complete).not.toHaveBeenCalled();
  });

  it('falls back to vector match on router LLM timeout when score >= 0.68', async () => {
    mockVector.search.mockResolvedValue([
      { skillId: 'ux_design_doc', score: 0.72 },
    ]);
    mockOllama.complete.mockRejectedValue(new Error('The operation was aborted due to timeout'));

    const res = await router.route('ux specification');
    expect(res.skillId).toBe('ux_design_doc');
    expect(res.reason).toBe('vector_fallback');
  });

  it('recovers skill_id and confidence when router JSON is truncated in reason field', async () => {
    mockOllama.complete.mockResolvedValue(
      '{"skill_id": "ux_design_doc", "confidence": 0.91, "reason": "User asked for UX doc which requires',
    );

    const res = await router.route('design a UX doc');
    expect(res.skillId).toBe('ux_design_doc');
    expect(res.confidence).toBe(0.91);
    expect(res.reason).toBe('truncated_json_recovered');
  });
});
