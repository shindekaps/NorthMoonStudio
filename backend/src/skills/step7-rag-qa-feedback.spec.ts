import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { initializeDatabaseSchema } from '../database/database.schema';
import type { DatabaseService } from '../database/database.service';
import { FeedbackService } from '../feedback/feedback.service';
import { MemoryService } from '../memory/memory.service';
import { OllamaVisionService } from '../ollama/ollama-vision.service';
import { splitMarkdownSections } from './skill-vector.service';
import {
  BENCHMARK_PROMPTS,
  evaluatePipelineMetrics,
} from './pipeline/benchmark-prompts';

describe('Step 7: Section Chunking, Vision Critique, Feedback & Memory', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    initializeDatabaseSchema(db);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    db.close();
  });

  it('splits skill markdown into ## sections for section-level indexing', () => {
    const md = [
      'Intro paragraph.',
      '## Accessibility Rules',
      '- Use 44px touch targets.',
      '## Empty States',
      '- Include one CTA.',
    ].join('\n');
    const sections = splitMarkdownSections(md);
    expect(sections).toHaveLength(3);
    expect(sections[1].title).toBe('Accessibility Rules');
    expect(sections[2].title).toBe('Empty States');
  });

  it('stores skillId and injectedChunks on feedback and aggregates weak skills', () => {
    const feedback = new FeedbackService({ getDb: () => db } as unknown as DatabaseService);
    feedback.create({
      conversationId: 'c1',
      messageId: 'm1',
      model: 'qwen3:14b',
      userPrompt: 'Build habit tracker UI',
      modelAnswer: 'Summary',
      rating: -1,
      skillId: 'ui_prototype',
      injectedChunks: ['ui_prototype:layout.dashboard', 'ui_prototype:rules'],
    });
    feedback.create({
      conversationId: 'c1',
      messageId: 'm2',
      model: 'qwen3:14b',
      userPrompt: 'Create design spec PDF',
      modelAnswer: 'Summary',
      rating: 1,
      skillId: 'document',
      injectedChunks: ['document:type.design_spec'],
    });

    const all = feedback.getAll();
    expect(all[0].skillId).toBe('ui_prototype');
    expect(all[0].injectedChunks).toEqual([
      'ui_prototype:layout.dashboard',
      'ui_prototype:rules',
    ]);
    expect(feedback.getWeakSkillsSummary()).toEqual([
      { skillId: 'ui_prototype', thumbsDownCount: 1 },
    ]);
  });

  it('remembers preferred navigation and palette across sessions in MemoryService', () => {
    const memory = new MemoryService({ getDb: () => db } as unknown as DatabaseService);
    memory.rememberPreferencesFromMessage(
      'Always use bottom-tabs navigation and prefer a warm emerald palette for my apps.',
    );

    expect(memory.getPreferredNavigation()).toBe('bottom-tabs');
    expect(memory.getPreferredPalette()).toContain('warm emerald palette');
  });

  it('critiqueScreenshot returns structured JSON issues from Vision model', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          message: {
            content: JSON.stringify({
              issues: [
                {
                  severity: 'high',
                  area: 'sidebar',
                  description: 'Nav labels clip on narrow width',
                  fix: 'Allow text wrap or shorten label',
                },
              ],
            }),
          },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const vision = new OllamaVisionService(
      {
        listModels: vi.fn().mockResolvedValue({
          isConnected: true,
          models: [{ id: 'qwen2.5vl:7b', name: 'qwen2.5vl:7b', isChatModel: true, capabilities: ['vision'] }],
        }),
      } as any,
      { runOnGpu: vi.fn((_m, _p, _l, fn) => fn()) } as any,
    );

    const issues = await vision.critiqueScreenshot('ZmFrZS1wbmc=');
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('high');
    expect(issues[0].area).toBe('sidebar');
  });

  it('defines 10 fixed benchmark prompts and evaluates run metrics', () => {
    expect(BENCHMARK_PROMPTS).toHaveLength(10);
    const metrics = evaluatePipelineMetrics('fintech-dashboard-ui', {
      runId: 'run-1',
      content: '<section data-screen="a">OK</section>',
      title: 'Fintech',
      outputType: 'html',
      postAction: 'none',
      units: [
        { id: 'a', title: 'A', status: 'ok', attempts: 1, promptTokens: 100, outputTokens: 200, failureReasons: [] },
        { id: 'b', title: 'B', status: 'repaired', attempts: 2, promptTokens: 150, outputTokens: 250, failureReasons: [] },
      ],
      retries: 1,
      promptTokens: 250,
      outputTokens: 450,
      durationMs: 1200,
    });
    expect(metrics.unitsPlanned).toBe(2);
    expect(metrics.unitsOkOrRepaired).toBe(2);
    expect(metrics.placeholdersLeaked).toBe(0);
    expect(metrics.retries).toBe(1);
  });
});
