import { describe, expect, it, vi } from 'vitest';
import * as path from 'node:path';
import type { OllamaService } from '../../ollama/ollama.service';
import type { SkillSyncService } from '../skill-sync.service';
import type { Skill } from '../skills.types';
import { PipelineRunnerService } from './pipeline-runner.service';
import { SkillLoaderService } from './skill-loader.service';
import {
  assembleUiPrototypeShell,
  missingScreens,
  validateUiScreen,
} from './ui-prototype-shell';

const makeUiSkill = (): Skill => ({
  id: 'ui_prototype',
  name: 'UI Prototype',
  description: 'Interactive HTML/CSS/JS UI prototypes',
  examples: ['build a habit tracker UI'],
  output_type: 'html',
  post_action: 'none',
  output: { default: 'html_file', on_document_request: 'none' },
  multi_step: true,
  pipeline: 'ui_prototype',
  version: 2,
  enabled: true,
  prompt: 'Write one screen.',
  hash: 'hash-ui',
});

const makeDocSkill = (): Skill => ({
  id: 'document',
  name: 'Document Generator',
  description: 'Generate documents',
  examples: ['create a report'],
  output_type: 'html',
  post_action: 'render_pdf',
  output: { default: 'chat', on_document_request: 'render_pdf' },
  template: 'document',
  multi_step: true,
  pipeline: 'document',
  version: 2,
  enabled: true,
  prompt: 'Generate document.',
  hash: 'hash-doc',
});

describe('ui-prototype-shell & PipelineRunnerService', () => {
  const skillsDir = path.resolve(process.cwd(), 'skills');
  const loader = new SkillLoaderService({ skillsDir } as SkillSyncService);

  it('loads layouts, rules, tokens, type hints, and presets from disk', () => {
    expect(loader.loadTokensCss('ui_prototype')).toContain('--ui-accent:');
    expect(loader.loadLayoutPattern('ui_prototype', 'dashboard')).toContain('KPI');
    expect(loader.loadRules('ui_prototype')).toContain('44px');
    expect(loader.loadDocumentTypeHint('design_spec')).toContain('44x44px');
    expect(loader.loadPreset('document', 'cbse_blueprint')).toBeTruthy();
  });

  it('validates screens, detects placeholders/truncation, and assembles shell', () => {
    const plan = {
      appName: 'HabitFlow',
      navigation: 'sidebar' as const,
      screens: [
        {
          id: 'overview',
          title: 'Overview',
          purpose: 'Daily streaks',
          layout: 'dashboard' as const,
          components: ['kpi', 'table'],
        },
        {
          id: 'empty',
          title: 'Empty',
          purpose: 'Empty state',
          layout: 'empty-state' as const,
          components: ['empty'],
        },
      ],
    };

    const validSection = `<section data-screen="overview" class="screen"><div class="row"><h2>HabitFlow Today</h2><button class="btn btn-primary">Add</button></div><div class="grid"><div class="card"><strong>Streak</strong><p>14 days active across 4 daily habits.</p></div><div class="card"><strong>Completion</strong><p>86% completed this week across mornings and evenings.</p></div></div><div class="skeleton"></div><div class="empty">No archived habits yet.</div><script>alert(1)</script></section>`;
    const v1 = validateUiScreen(plan.screens[0], validSection);
    expect(v1.valid).toBe(true);
    expect(v1.cleanedHtml).not.toContain('<script>');

    const badPlaceholder = `<section data-screen="empty" class="screen"><div class="empty">[App Name] ${'x'.repeat(300)}</div></section>`;
    expect(validateUiScreen(plan.screens[1], badPlaceholder).valid).toBe(false);
    expect(
      validateUiScreen(plan.screens[0], validSection, { outputCut: true, promptTruncated: false })
        .valid,
    ).toBe(false);

    expect(missingScreens(plan, { overview: v1.cleanedHtml, empty: badPlaceholder })).toHaveLength(1);

    const html = assembleUiPrototypeShell(
      plan,
      { overview: v1.cleanedHtml, empty: '<section data-screen="empty" class="screen"><div class="empty">Start tracking habits today.</div></section>' },
      loader.loadTokensCss('ui_prototype'),
    );
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('data-nav="overview"');
    expect(html).toContain('data-nav="empty"');
    expect(html).toContain('syncHash');
  });

  it('runs ui_prototype pipeline with targeted repair only for failed screens', async () => {
    const validScreen = (id: string, title: string) =>
      `<section data-screen="${id}" class="screen"><div class="row"><h2>${title}</h2><button class="btn btn-primary" data-open="m1">New</button></div><div class="card"><table class="table"><thead><tr><th>Habit</th><th>Streak</th></tr></thead><tbody><tr><td>Morning Run</td><td>12d</td></tr><tr><td>Read 20 pages</td><td>8d</td></tr></tbody></table></div><div class="skeleton"></div><div class="empty">All caught up for today.</div></section>`;

    const completeDetailed = vi
      .fn()
      // 1. Plan
      .mockResolvedValueOnce({
        text: JSON.stringify({
          appName: 'Habit Tracker',
          navigation: 'bottom-tabs',
          screens: [
            { id: 'today', title: 'Today', purpose: 'Daily check-in', layout: 'dashboard', components: ['kpi', 'list'] },
            { id: 'history', title: 'History', purpose: 'Past logs', layout: 'table', components: ['table'] },
          ],
        }),
        promptTokens: 150,
        outputTokens: 80,
        outputCut: false,
        promptTruncated: false,
      })
      // 2. Screen 1 ok
      .mockResolvedValueOnce({
        text: validScreen('today', 'Today'),
        promptTokens: 200,
        outputTokens: 220,
        outputCut: false,
        promptTruncated: false,
      })
      // 3. Screen 2 fails (too short + placeholder)
      .mockResolvedValueOnce({
        text: '<section data-screen="history" class="screen">TODO</section>',
        promptTokens: 200,
        outputTokens: 30,
        outputCut: false,
        promptTruncated: false,
      })
      // 4. Repair ONLY Screen 2
      .mockResolvedValueOnce({
        text: validScreen('history', 'History'),
        promptTokens: 220,
        outputTokens: 230,
        outputCut: false,
        promptTruncated: false,
      });

    const runner = new PipelineRunnerService(
      { completeDetailed } as unknown as OllamaService,
      loader,
    );
    const res = await runner.run({
      skill: makeUiSkill(),
      userQuery: 'Design the screens for a habit tracker',
    });

    expect(completeDetailed).toHaveBeenCalledTimes(4);
    expect(res.retries).toBe(1);
    expect(res.units.map((u) => u.status)).toEqual(['ok', 'repaired']);
    expect(res.content).toContain('nav-bottom-tabs');
    expect(res.content).toContain('data-screen="today"');
    expect(res.content).toContain('data-screen="history"');
  });

  it('runs document pipeline for design_spec using deterministic contrast and wireframe code', async () => {
    const completeDetailed = vi
      .fn()
      // 1. Outline
      .mockResolvedValueOnce({
        text: JSON.stringify({
          title: 'Pulse Fitness Design Spec',
          type: 'design_spec',
          sections: [
            { id: 'brief', heading: '1. Design brief', blocks: ['prose'] },
            { id: 'colors', heading: '2. Color system and contrast', blocks: ['table'] },
            { id: 'layout', heading: '5. Layout and wireframes', blocks: ['wireframe'] },
          ],
        }),
        promptTokens: 120,
        outputTokens: 70,
        outputCut: false,
        promptTruncated: false,
      })
      // 2. Palette hues JSON
      .mockResolvedValueOnce({
        text: JSON.stringify({
          paperLight: '#F7FAF9',
          paperDark: '#0D1715',
          inkLight: '#102A24',
          inkDark: '#E6F4F1',
          accentLight: '#0D9488',
          accentDark: '#2DD4BF',
        }),
        promptTokens: 80,
        outputTokens: 60,
        outputCut: false,
        promptTruncated: false,
      })
      // 3. Brief prose section
      .mockResolvedValueOnce({
        text: '<section class="spec-section"><h2>1. Design brief</h2><p>Pulse is a daily workout and recovery tracker designed for iOS and Android athletes needing quick logging.</p></section>',
        promptTokens: 140,
        outputTokens: 90,
        outputCut: false,
        promptTruncated: false,
      })
      // 4. Wireframe JSON
      .mockResolvedValueOnce({
        text: JSON.stringify({
          variant: 'topnav',
          brand: 'Pulse',
          nav: ['Today', 'Workouts', 'Trends'],
          activeNav: 0,
          cards: [{ title: 'Active Minutes', text: '42 / 45 min goal' }],
        }),
        promptTokens: 110,
        outputTokens: 80,
        outputCut: false,
        promptTruncated: false,
      });

    const runner = new PipelineRunnerService(
      { completeDetailed } as unknown as OllamaService,
      loader,
    );
    const res = await runner.run({
      skill: makeDocSkill(),
      userQuery: 'Create a document for the design spec of a fitness app',
      documentType: 'design_spec',
      requestedPostAction: 'render_pdf',
    });

    expect(res.outputType).toBe('html');
    expect(res.postAction).toBe('render_pdf');
    expect(res.tokensCss).toContain('--spec-accent:');
    expect(res.content).toContain('WCAG AA contrast verification');
    expect(res.content).toContain('wf-desktop wf-topnav');
    expect(res.content).toContain('Pulse');
  });
});
