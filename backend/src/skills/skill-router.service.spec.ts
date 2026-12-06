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
    const doc = makeSkill('document');
    const ui = makeSkill('ui_prototype');
    const img = makeSkill('image_generation');
    mockSync = {
      getEnabledSkills: vi.fn().mockReturnValue([doc, ui, img]),
      getSkill: vi.fn((id: string) =>
        [doc, ui, img].find((s) => s.id === id),
      ),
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

  it('returns matched skill and document_type when confidence >= threshold', async () => {
    mockOllama.complete.mockResolvedValue(
      JSON.stringify({
        skill_id: 'document',
        intent: 'chat',
        document_type: 'design_spec',
        confidence: 0.92,
        reason: 'User asked for UX design spec',
      }),
    );

    const res = await router.route('design a UX doc for my app');
    expect(res.skillId).toBe('document');
    expect(res.documentType).toBe('design_spec');
    expect(res.confidence).toBe(0.92);
    expect(res.skill?.id).toBe('document');
    expect(mockVector.search).not.toHaveBeenCalled();
  });

  it('routes code intent to coder without needing a code_help skill', async () => {
    mockOllama.complete.mockResolvedValue(
      JSON.stringify({
        skill_id: 'none',
        intent: 'code',
        document_type: null,
        confidence: 0.9,
        reason: 'TypeScript debugging request',
      }),
    );

    const res = await router.route('fix this TypeScript async bug');
    expect(res.skillId).toBe('none');
    expect(res.intent).toBe('code');
  });

  it('uses hard override when user explicitly requests a presentation or prototype', async () => {
    const pres = await router.route('make a 6-slide presentation for an AI startup');
    expect(pres.skillId).toBe('document');
    expect(pres.documentType).toBe('presentation');
    expect(pres.reason).toBe('hard_override');
    expect(mockOllama.complete).not.toHaveBeenCalled();

    const proto = await router.route('build an interactive prototype for a habit tracker');
    expect(proto.skillId).toBe('ui_prototype');
    expect(proto.reason).toBe('hard_override');
  });

  it('falls back to "none" when confidence is below threshold', async () => {
    mockOllama.complete.mockResolvedValue(
      JSON.stringify({
        skill_id: 'document',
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

  it('routes directly via vector search when > 5 skills and cosine score/margin are high', async () => {
    const manySkills = [
      'document',
      'ui_prototype',
      'image_generation',
      'extra_1',
      'extra_2',
      'extra_3',
    ].map((id) => makeSkill(id));
    mockSync.getEnabledSkills.mockReturnValue(manySkills);
    mockSync.getSkill.mockImplementation((id: string) =>
      manySkills.find((s) => s.id === id),
    );
    mockVector.search.mockResolvedValue([
      { skillId: 'document', score: 0.85 },
      { skillId: 'ui_prototype', score: 0.5 },
    ]);

    const res = await router.route('design a UX doc for my app');
    expect(res.skillId).toBe('document');
    expect(res.reason).toBe('vector_direct');
    expect(mockOllama.complete).not.toHaveBeenCalled();
  });

  it('falls back to vector match on router LLM timeout when > 5 skills and score >= 0.68', async () => {
    const manySkills = [
      'document',
      'ui_prototype',
      'image_generation',
      'extra_1',
      'extra_2',
      'extra_3',
    ].map((id) => makeSkill(id));
    mockSync.getEnabledSkills.mockReturnValue(manySkills);
    mockSync.getSkill.mockImplementation((id: string) =>
      manySkills.find((s) => s.id === id),
    );
    mockVector.search.mockResolvedValue([
      { skillId: 'document', score: 0.72 },
    ]);
    mockOllama.complete.mockRejectedValue(new Error('The operation was aborted due to timeout'));

    const res = await router.route('ux specification');
    expect(res.skillId).toBe('document');
    expect(res.reason).toBe('vector_fallback');
  });

  it('recovers skill_id and confidence when router JSON is truncated in reason field', async () => {
    mockOllama.complete.mockResolvedValue(
      '{"skill_id": "document", "confidence": 0.91, "reason": "User asked for UX doc which requires',
    );

    const res = await router.route('design a UX doc');
    expect(res.skillId).toBe('document');
    expect(res.confidence).toBe(0.91);
    expect(res.reason).toBe('truncated_json_recovered');
  });

  it('resolves document intent deterministically and uses router fallback only when unsure', async () => {
    expect(await router.resolveDocumentIntent('Create a document for the fitness app')).toBe('yes');
    expect(await router.resolveDocumentIntent('What should a visual design spec contain?')).toBe('no');
    expect(mockOllama.complete).not.toHaveBeenCalled();

    mockOllama.complete.mockResolvedValueOnce(JSON.stringify({ document: false }));
    expect(await router.resolveDocumentIntent('What goes in a design document?')).toBe('no');
    expect(mockOllama.complete).toHaveBeenCalledTimes(1);

    mockOllama.complete.mockResolvedValueOnce(JSON.stringify({ document: true }));
    expect(await router.resolveDocumentIntent('Need the quarterly report PDF')).toBe('yes');
    expect(mockOllama.complete).toHaveBeenCalledTimes(2);
  });
});
