import { Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import puppeteer from 'puppeteer';
import { DatabaseService } from '../../database/database.service';
import { GpuPriority } from '../../ollama/gpu-scheduler.service';
import { MODEL_ROLES } from '../../ollama/model-roles.config';
import { OllamaService } from '../../ollama/ollama.service';
import type { DocumentTypeHint } from '../skill-router.service';
import { stripCodeFences } from '../handlers/output-validator';
import {
  deriveColorSystem,
  renderMotionDefaultsSection,
  renderSpacingAndZIndexSection,
  type DerivedColorSystem,
  type DesignPaletteInput,
} from '../design-spec/color-contrast';
import { renderWireframe, type WireframeSpec } from '../design-spec/wireframe-renderer';
import type { Skill, SkillPostAction } from '../skills.types';
import {
  DOCUMENT_OUTLINE_SCHEMA,
  PALETTE_HUES_SCHEMA,
  PRESENTATION_SCHEMA,
  SCREEN_PLAN_SCHEMA,
  type DocumentOutline,
  type DocumentOutlineSection,
  type NavigationStyle,
  type PipelineProgressEvent,
  type PipelineRunResult,
  type PipelineUnitTelemetry,
  type ScreenLayoutType,
  type ScreenPlan,
  type ScreenPlanItem,
} from './pipeline.types';
import { SkillLoaderService, type CbseBlueprintPreset } from './skill-loader.service';
import {
  assembleUiPrototypeShell,
  PLACEHOLDER_REGEX,
  UI_PROTOTYPE_CLASS_LIST,
  validateUiScreen,
} from './ui-prototype-shell';

const ALLOWED_LAYOUTS = new Set<ScreenLayoutType>([
  'dashboard',
  'list-detail',
  'form',
  'table',
  'empty-state',
  'settings',
]);

const ALLOWED_NAVS = new Set<NavigationStyle>(['sidebar', 'topbar', 'bottom-tabs']);

@Injectable()
export class PipelineRunnerService {
  private readonly logger = new Logger(PipelineRunnerService.name);

  constructor(
    private readonly ollamaService: OllamaService,
    private readonly skillLoader: SkillLoaderService,
    @Optional() private readonly databaseService?: DatabaseService,
  ) {}

  /**
   * Executes the multi-step plan -> per-unit generate -> validate -> repair -> assemble
   * pipeline for `ui_prototype` or `document` skills.
   */
  async run(params: {
    skill: Skill;
    userQuery: string;
    contextText?: string;
    conversationId?: string;
    documentType?: DocumentTypeHint;
    requestedPostAction?: SkillPostAction;
    preferredNavigation?: NavigationStyle;
    preferredPalette?: string;
    enableVisionQa?: boolean;
    onProgress?: (event: PipelineProgressEvent) => void;
  }): Promise<PipelineRunResult> {
    if (params.skill.id === 'ui_prototype' || params.skill.pipeline === 'ui_prototype') {
      return this.runUiPrototypePipeline(params);
    }
    return this.runDocumentPipeline(params);
  }

  async runUiPrototypePipeline(params: {
    skill: Skill;
    userQuery: string;
    contextText?: string;
    conversationId?: string;
    preferredNavigation?: NavigationStyle;
    preferredPalette?: string;
    enableVisionQa?: boolean;
    onProgress?: (event: PipelineProgressEvent) => void;
  }): Promise<PipelineRunResult> {
    const startedAt = Date.now();
    const runId = `run-${randomUUID().slice(0, 8)}`;
    let promptTokens = 0;
    let outputTokens = 0;
    let totalRetries = 0;
    const injectedChunks = new Set<string>(['ui_prototype:rules']);

    params.onProgress?.({
      stage: 'plan',
      done: 0,
      total: 1,
      message: 'Planning UI screens and navigation...',
    });

    const planRes = await this.ollamaService.completeDetailed({
      model: MODEL_ROLES.chat,
      format: SCREEN_PLAN_SCHEMA,
      temperature: 0.3,
      numCtx: 8192,
      numPredict: 1500,
      repeatPenalty: 1.05,
      think: false,
      priority: GpuPriority.INTERACTIVE,
      timeoutMs: 90_000,
      label: 'ui-plan',
      messages: [
        {
          role: 'system',
          content: [
            'You are a product architect planning a multi-screen interactive UI prototype.',
            'If the user explicitly names screens, use those exact screen names and order; otherwise propose 4 to 6 screens.',
            'Always include one empty or error state screen (layout: "empty-state") or settings screen.',
            params.preferredNavigation
              ? `User preferred navigation style (use unless request specifies otherwise): "${params.preferredNavigation}".`
              : 'Allowed navigation: "sidebar", "topbar", or "bottom-tabs".',
            params.preferredPalette
              ? `User preferred visual palette/theme: ${params.preferredPalette}.`
              : '',
            'Allowed layouts: "dashboard", "list-detail", "form", "table", "empty-state", "settings".',
            'Screen ids must be lowercase alphanumeric slugs with hyphens (e.g. "overview", "habit-list").',
            'Return ONLY valid JSON matching the schema.',
          ]
            .filter(Boolean)
            .join('\n'),
        },
        {
          role: 'user',
          content: params.contextText
            ? `${params.userQuery}\n\nAdditional Context:\n${params.contextText.slice(0, 2000)}`
            : params.userQuery,
        },
      ],
    });
    promptTokens += planRes.promptTokens ?? 0;
    outputTokens += planRes.outputTokens ?? 0;

    const plan = this.normalizeScreenPlan(planRes.text, params.userQuery);
    const rulesText = this.skillLoader.loadRules('ui_prototype', 1800);
    const tokensCss = this.skillLoader.loadTokensCss('ui_prototype');
    const classList = UI_PROTOTYPE_CLASS_LIST.join(', ');

    const screensById: Record<string, string> = {};
    const units: PipelineUnitTelemetry[] = [];
    const failedScreens: Array<{ screen: ScreenPlanItem; unit: PipelineUnitTelemetry; lastHtml: string }> = [];

    // Generate all screens back-to-back on the coder model to avoid GPU swaps
    for (let i = 0; i < plan.screens.length; i++) {
      const screen = plan.screens[i];
      params.onProgress?.({
        stage: 'screen',
        done: i,
        total: plan.screens.length,
        message: `Screen ${i + 1} of ${plan.screens.length}: ${screen.title}`,
      });

      const layoutChunk = this.skillLoader.loadLayoutPattern('ui_prototype', screen.layout);
      if (layoutChunk) {
        injectedChunks.add(`ui_prototype:layout.${screen.layout}`);
      }
      const gen = await this.ollamaService.completeDetailed({
        model: MODEL_ROLES.coder,
        temperature: 0.2,
        numCtx: 8192,
        numPredict: 3000,
        repeatPenalty: 1.0,
        think: false,
        priority: GpuPriority.INTERACTIVE,
        timeoutMs: 240_000,
        label: `ui-screen:${screen.id}`,
        messages: [
          {
            role: 'system',
            content: this.buildScreenPrompt(screen, classList, layoutChunk, rulesText),
          },
          {
            role: 'user',
            content: `App: ${plan.appName} (navigation: ${plan.navigation}). User request: ${params.userQuery}`,
          },
        ],
      });
      promptTokens += gen.promptTokens ?? 0;
      outputTokens += gen.outputTokens ?? 0;

      const validation = validateUiScreen(screen, gen.text, gen);
      const unit: PipelineUnitTelemetry = {
        id: screen.id,
        title: screen.title,
        status: validation.valid ? 'ok' : 'failed',
        attempts: 1,
        promptTokens: gen.promptTokens ?? 0,
        outputTokens: gen.outputTokens ?? 0,
        failureReasons: validation.reasons,
      };
      units.push(unit);
      screensById[screen.id] = validation.cleanedHtml;

      if (!validation.valid) {
        failedScreens.push({ screen, unit, lastHtml: validation.cleanedHtml });
      }
    }

    // Targeted repair loop (max 2 rounds, regenerating ONLY failures, still on coder model)
    let pending = failedScreens;
    for (let round = 1; round <= 2 && pending.length > 0; round++) {
      const nextPending: typeof pending = [];
      for (const item of pending) {
        totalRetries++;
        params.onProgress?.({
          stage: 'repair',
          done: round,
          total: 2,
          message: `Repairing screen "${item.screen.title}" (round ${round}/2)...`,
        });

        const layoutChunk = this.skillLoader.loadLayoutPattern(
          'ui_prototype',
          item.screen.layout,
        );
        const repairRes = await this.ollamaService.completeDetailed({
          model: MODEL_ROLES.coder,
          temperature: 0.1,
          numCtx: 8192,
          numPredict: item.unit.failureReasons.includes('output_cut') ? 4096 : 3000,
          repeatPenalty: 1.0,
          think: false,
          priority: GpuPriority.INTERACTIVE,
          timeoutMs: 240_000,
          label: `ui-repair:${item.screen.id}:r${round}`,
          messages: [
            {
              role: 'system',
              content: this.buildScreenPrompt(item.screen, classList, layoutChunk, rulesText),
            },
            {
              role: 'user',
              content: [
                `App: ${plan.appName}. User request: ${params.userQuery}`,
                `Previous output failed validation (${item.unit.failureReasons.join(', ')}).`,
                `Regenerate the COMPLETE <section data-screen="${item.screen.id}" class="screen">...</section> with >= 300 characters, realistic sample data, and zero placeholders.`,
              ].join('\n'),
            },
          ],
        });
        promptTokens += repairRes.promptTokens ?? 0;
        outputTokens += repairRes.outputTokens ?? 0;

        const recheck = validateUiScreen(item.screen, repairRes.text, repairRes);
        item.unit.attempts++;
        item.unit.promptTokens += repairRes.promptTokens ?? 0;
        item.unit.outputTokens += repairRes.outputTokens ?? 0;
        item.unit.failureReasons = recheck.reasons;
        screensById[item.screen.id] = recheck.cleanedHtml;

        if (recheck.valid) {
          item.unit.status = 'repaired';
        } else {
          nextPending.push({ ...item, lastHtml: recheck.cleanedHtml });
        }
      }
      pending = nextPending;
    }

    params.onProgress?.({
      stage: 'assemble',
      done: plan.screens.length,
      total: plan.screens.length,
      message: 'Assembling self-contained interactive UI prototype...',
    });

    let assembledHtml = assembleUiPrototypeShell(plan, screensById, tokensCss);

    // Optional batched Vision QA pass (runs after all coder calls finish to avoid model thrashing)
    const runVisionQa =
      params.enableVisionQa ?? process.env.ENABLE_VISION_QA === 'true';
    if (runVisionQa && plan.screens.length > 0) {
      const qaFix = await this.runVisionQaPass(
        assembledHtml,
        plan,
        screensById,
        classList,
        rulesText,
        params.userQuery,
      );
      if (qaFix.fixed) {
        totalRetries++;
        promptTokens += qaFix.promptTokens;
        outputTokens += qaFix.outputTokens;
        assembledHtml = assembleUiPrototypeShell(plan, screensById, tokensCss);
      }
    }

    const durationMs = Date.now() - startedAt;
    const anyFailed = units.some((u) => u.status === 'failed');
    const chunkList = Array.from(injectedChunks);
    this.logger.log(`[${runId}] injectedChunks=${chunkList.join(', ')}`);

    this.persistPipelineRun({
      runId,
      conversationId: params.conversationId,
      skillId: params.skill.id,
      documentType: 'ui_prototype',
      planJson: JSON.stringify(plan),
      unitsJson: JSON.stringify(units),
      status: anyFailed ? 'partial' : 'ok',
      retries: totalRetries,
      promptTokens,
      outputTokens,
      durationMs,
    });

    return {
      runId,
      content: assembledHtml,
      title: plan.appName,
      outputType: 'html',
      postAction: 'none',
      injectedChunks: chunkList,
      units,
      retries: totalRetries,
      promptTokens,
      outputTokens,
      durationMs,
    };
  }

  async runDocumentPipeline(params: {
    skill: Skill;
    userQuery: string;
    contextText?: string;
    conversationId?: string;
    documentType?: DocumentTypeHint;
    requestedPostAction?: SkillPostAction;
    preferredPalette?: string;
    onProgress?: (event: PipelineProgressEvent) => void;
  }): Promise<PipelineRunResult> {
    const startedAt = Date.now();
    const runId = `run-${randomUUID().slice(0, 8)}`;
    const inferredType = params.documentType ?? this.inferDocumentType(params.userQuery);
    const postAction =
      params.requestedPostAction && params.requestedPostAction !== 'none'
        ? params.requestedPostAction
        : inferredType === 'presentation'
          ? 'render_pptx'
          : 'render_pdf';

    if (inferredType === 'presentation' && postAction === 'render_pptx') {
      return this.runPresentationPipeline({
        ...params,
        runId,
        startedAt,
      });
    }

    let promptTokens = 0;
    let outputTokens = 0;
    let totalRetries = 0;

    const typeHint = this.skillLoader.loadDocumentTypeHint(inferredType);
    const blueprintHint =
      inferredType === 'question_paper'
        ? this.buildCbseBlueprintHint(params.userQuery)
        : '';
    const injectedChunks = [
      `document:type.${inferredType}`,
      ...(blueprintHint ? ['document:preset.cbse_blueprint'] : []),
    ];

    params.onProgress?.({
      stage: 'outline',
      done: 0,
      total: 1,
      message: 'Planning document outline...',
    });

    const outlineRes = await this.ollamaService.completeDetailed({
      model: MODEL_ROLES.chat,
      format: DOCUMENT_OUTLINE_SCHEMA,
      temperature: 0.3,
      numCtx: 8192,
      numPredict: 1500,
      repeatPenalty: 1.05,
      think: false,
      priority: GpuPriority.INTERACTIVE,
      timeoutMs: 90_000,
      label: `doc-outline:${inferredType}`,
      messages: [
        {
          role: 'system',
          content: [
            'You are a document architect. Plan a focused outline of 4 to 6 sections as JSON.',
            `Document type: ${inferredType}.`,
            typeHint ? `Type rules:\n${typeHint}` : '',
            blueprintHint,
            'Return ONLY valid JSON matching the schema.',
          ]
            .filter(Boolean)
            .join('\n\n'),
        },
        {
          role: 'user',
          content: params.contextText
            ? `${params.userQuery}\n\nReference Context:\n${params.contextText.slice(0, 3000)}`
            : params.userQuery,
        },
      ],
    });
    promptTokens += outlineRes.promptTokens ?? 0;
    outputTokens += outlineRes.outputTokens ?? 0;

    const outline = this.normalizeDocumentOutline(
      outlineRes.text,
      inferredType,
      params.userQuery,
    );

    let colorSystem: DerivedColorSystem | null = null;
    if (outline.type === 'design_spec') {
      const paletteRes = await this.ollamaService.completeDetailed({
        model: MODEL_ROLES.chat,
        format: PALETTE_HUES_SCHEMA,
        temperature: 0.3,
        numCtx: 4096,
        numPredict: 400,
        repeatPenalty: 1.05,
        think: false,
        priority: GpuPriority.INTERACTIVE,
        timeoutMs: 60_000,
        label: 'doc-palette',
        messages: [
          {
            role: 'system',
            content: [
              'Choose a domain-appropriate light/dark hex palette (#RRGGBB) for this app. Do NOT default to #1B6F75 or #F5F6F3 unless requested. Return ONLY JSON.',
              params.preferredPalette ? `User palette preference: ${params.preferredPalette}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
          },
          { role: 'user', content: params.userQuery },
        ],
      });
      promptTokens += paletteRes.promptTokens ?? 0;
      outputTokens += paletteRes.outputTokens ?? 0;
      colorSystem = deriveColorSystem(this.parsePaletteInput(paletteRes.text));
    }

    const sectionHtmlById: Record<string, string> = {};
    const units: PipelineUnitTelemetry[] = [];
    const failedSections: Array<{
      sec: DocumentOutlineSection;
      unit: PipelineUnitTelemetry;
    }> = [];

    for (let i = 0; i < outline.sections.length; i++) {
      const sec = outline.sections[i];
      params.onProgress?.({
        stage: 'section',
        done: i,
        total: outline.sections.length,
        message: `Section ${i + 1} of ${outline.sections.length}: ${sec.heading}`,
      });

      // Deterministic code-built sections for design_spec
      if (outline.type === 'design_spec') {
        if (/color|palette|contrast/i.test(sec.heading) && colorSystem) {
          sectionHtmlById[sec.id] = `<section class="spec-section">
  <h2>${this.esc(sec.heading)}</h2>
  <h3>Color tokens</h3>
  ${colorSystem.colorTokensTableHtml}
  <h3>WCAG AA contrast verification</h3>
  ${colorSystem.contrastTableHtml}
</section>`;
          units.push({
            id: sec.id,
            title: sec.heading,
            status: 'ok',
            attempts: 1,
            promptTokens: 0,
            outputTokens: 0,
            failureReasons: [],
          });
          continue;
        }
        if (/spacing|elevation|z-index/i.test(sec.heading)) {
          sectionHtmlById[sec.id] = renderSpacingAndZIndexSection();
          units.push({
            id: sec.id,
            title: sec.heading,
            status: 'ok',
            attempts: 1,
            promptTokens: 0,
            outputTokens: 0,
            failureReasons: [],
          });
          continue;
        }
        if (/motion|animation/i.test(sec.heading)) {
          sectionHtmlById[sec.id] = renderMotionDefaultsSection();
          units.push({
            id: sec.id,
            title: sec.heading,
            status: 'ok',
            attempts: 1,
            promptTokens: 0,
            outputTokens: 0,
            failureReasons: [],
          });
          continue;
        }
        if (/token|implementation/i.test(sec.heading) && colorSystem) {
          sectionHtmlById[sec.id] = `<section class="spec-section">
  <h2>${this.esc(sec.heading)}</h2>
  <p>Production CSS custom properties using <code>light-dark()</code> derived from verified AA tokens:</p>
  <pre class="code-block"><code>${this.esc(colorSystem.implementationTokensCss)}</code></pre>
</section>`;
          units.push({
            id: sec.id,
            title: sec.heading,
            status: 'ok',
            attempts: 1,
            promptTokens: 0,
            outputTokens: 0,
            failureReasons: [],
          });
          continue;
        }
        if (sec.blocks.includes('wireframe') || /layout|wireframe|screen/i.test(sec.heading)) {
          const wfRes = await this.ollamaService.completeDetailed({
            model: MODEL_ROLES.chat,
            format: 'json',
            temperature: 0.2,
            numCtx: 8192,
            numPredict: 1200,
            repeatPenalty: 1.05,
            think: false,
            priority: GpuPriority.INTERACTIVE,
            timeoutMs: 90_000,
            label: `doc-wireframe:${sec.id}`,
            messages: [
              {
                role: 'system',
                content:
                  'Return ONLY compact JSON for a UI wireframe: {"variant":"sidebar"|"topnav","brand":"...","primaryAction":"...","nav":["..."],"activeNav":0,"topbar":["..."],"cards":[{"title":"...","text":"..."}],"footer":"...","panel":{"title":"...","cards":["..."]},"mobile":{"title":"...","footer":"..."},"modal":{"title":"...","body":"...","cancel":"Cancel","confirm":"Confirm"}}. Use realistic app labels, never placeholders.',
              },
              { role: 'user', content: `${outline.title}: ${sec.purpose || sec.heading}` },
            ],
          });
          promptTokens += wfRes.promptTokens ?? 0;
          outputTokens += wfRes.outputTokens ?? 0;
          const wfHtml = this.tryRenderWireframeFromJson(wfRes.text, outline.title);
          sectionHtmlById[sec.id] = `<section class="spec-section">
  <h2>${this.esc(sec.heading)}</h2>
  ${wfHtml}
</section>`;
          units.push({
            id: sec.id,
            title: sec.heading,
            status: 'ok',
            attempts: 1,
            promptTokens: wfRes.promptTokens ?? 0,
            outputTokens: wfRes.outputTokens ?? 0,
            failureReasons: [],
          });
          continue;
        }
      }

      const secRes = await this.ollamaService.completeDetailed({
        model: MODEL_ROLES.chat,
        temperature: 0.3,
        numCtx: 8192,
        numPredict: 3000,
        repeatPenalty: 1.05,
        think: false,
        priority: GpuPriority.INTERACTIVE,
        timeoutMs: 240_000,
        label: `doc-section:${sec.id}`,
        messages: [
          {
            role: 'system',
            content: this.buildDocumentSectionPrompt(
              outline,
              sec,
              typeHint,
              blueprintHint,
            ),
          },
          {
            role: 'user',
            content: params.contextText
              ? `${params.userQuery}\n\nReference Context:\n${params.contextText.slice(0, 3500)}`
              : params.userQuery,
          },
        ],
      });
      promptTokens += secRes.promptTokens ?? 0;
      outputTokens += secRes.outputTokens ?? 0;

      const check = this.validateDocumentSection(secRes.text, secRes);
      const unit: PipelineUnitTelemetry = {
        id: sec.id,
        title: sec.heading,
        status: check.valid ? 'ok' : 'failed',
        attempts: 1,
        promptTokens: secRes.promptTokens ?? 0,
        outputTokens: secRes.outputTokens ?? 0,
        failureReasons: check.reasons,
      };
      units.push(unit);
      sectionHtmlById[sec.id] = check.cleanedHtml;
      if (!check.valid) {
        failedSections.push({ sec, unit });
      }
    }

    // Targeted repair loop (max 2 rounds)
    let pending = failedSections;
    for (let round = 1; round <= 2 && pending.length > 0; round++) {
      const nextPending: typeof pending = [];
      for (const item of pending) {
        totalRetries++;
        params.onProgress?.({
          stage: 'repair',
          done: round,
          total: 2,
          message: `Repairing section "${item.sec.heading}" (round ${round}/2)...`,
        });
        const repairRes = await this.ollamaService.completeDetailed({
          model: MODEL_ROLES.chat,
          temperature: 0.1,
          numCtx: 8192,
          numPredict: item.unit.failureReasons.includes('output_cut') ? 4096 : 3000,
          repeatPenalty: 1.0,
          think: false,
          priority: GpuPriority.INTERACTIVE,
          timeoutMs: 240_000,
          label: `doc-repair:${item.sec.id}:r${round}`,
          messages: [
            {
              role: 'system',
              content: this.buildDocumentSectionPrompt(
                outline,
                item.sec,
                typeHint,
                blueprintHint,
              ),
            },
            {
              role: 'user',
              content: `Previous output failed validation (${item.unit.failureReasons.join(', ')}). Regenerate ONLY <section class="spec-section"><h2>${item.sec.heading}</h2>...</section> completely with zero placeholders.`,
            },
          ],
        });
        promptTokens += repairRes.promptTokens ?? 0;
        outputTokens += repairRes.outputTokens ?? 0;

        const recheck = this.validateDocumentSection(repairRes.text, repairRes);
        item.unit.attempts++;
        item.unit.promptTokens += repairRes.promptTokens ?? 0;
        item.unit.outputTokens += repairRes.outputTokens ?? 0;
        item.unit.failureReasons = recheck.reasons;
        sectionHtmlById[item.sec.id] = recheck.cleanedHtml;
        if (recheck.valid) {
          item.unit.status = 'repaired';
        } else {
          nextPending.push(item);
        }
      }
      pending = nextPending;
    }

    const coverHtml =
      outline.type === 'design_spec'
        ? `<section class="cover-page">
  <div class="cover-eyebrow">Visual Design Specification</div>
  <h1 class="cover-title">${this.esc(outline.title)}</h1>
  <p class="cover-lead">Production visual design system tokens, verified WCAG AA contrast pairs, layout specs, and implementation tokens.</p>
  <div class="cover-meta">Version 1.0 &nbsp;|&nbsp; Light and dark themes</div>
  ${colorSystem ? colorSystem.swatchStripHtml : ''}
</section>`
        : `<h1>${this.esc(outline.title)}</h1>`;

    const assembledHtml = [
      coverHtml,
      ...outline.sections.map((s) => sectionHtmlById[s.id] ?? ''),
    ].join('\n\n');

    const durationMs = Date.now() - startedAt;
    const anyFailed = units.some((u) => u.status === 'failed');

    this.persistPipelineRun({
      runId,
      conversationId: params.conversationId,
      skillId: params.skill.id,
      documentType: outline.type,
      planJson: JSON.stringify(outline),
      unitsJson: JSON.stringify(units),
      status: anyFailed ? 'partial' : 'ok',
      retries: totalRetries,
      promptTokens,
      outputTokens,
      durationMs,
    });

    this.logger.log(`[${runId}] injectedChunks=${injectedChunks.join(', ')}`);

    return {
      runId,
      content: assembledHtml,
      title: outline.title,
      outputType: 'html',
      postAction,
      theme: outline.type === 'report' ? 'formal' : 'clean',
      tokensCss: colorSystem?.documentThemeCss,
      injectedChunks,
      units,
      retries: totalRetries,
      promptTokens,
      outputTokens,
      durationMs,
    };
  }

  private async runPresentationPipeline(params: {
    skill: Skill;
    userQuery: string;
    contextText?: string;
    conversationId?: string;
    runId: string;
    startedAt: number;
    onProgress?: (event: PipelineProgressEvent) => void;
  }): Promise<PipelineRunResult> {
    const typeHint = this.skillLoader.loadDocumentTypeHint('presentation');
    params.onProgress?.({
      stage: 'outline',
      done: 0,
      total: 1,
      message: 'Generating presentation slides...',
    });

    let promptTokens = 0;
    let outputTokens = 0;
    let retries = 0;
    let jsonText = '';

    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await this.ollamaService.completeDetailed({
        model: MODEL_ROLES.chat,
        format: PRESENTATION_SCHEMA,
        temperature: attempt === 1 ? 0.3 : 0.1,
        numCtx: 8192,
        numPredict: 3000,
        repeatPenalty: 1.05,
        think: false,
        priority: GpuPriority.INTERACTIVE,
        timeoutMs: 120_000,
        label: `doc-pptx:a${attempt}`,
        messages: [
          {
            role: 'system',
            content: [
              'You are a presentation designer. Return ONLY JSON matching the schema.',
              typeHint,
            ]
              .filter(Boolean)
              .join('\n\n'),
          },
          {
            role: 'user',
            content: params.contextText
              ? `${params.userQuery}\n\nContext:\n${params.contextText.slice(0, 3000)}`
              : params.userQuery,
          },
        ],
      });
      promptTokens += res.promptTokens ?? 0;
      outputTokens += res.outputTokens ?? 0;
      jsonText = stripCodeFences(res.text);
      if (!res.outputCut && this.isValidPresentationJson(jsonText)) {
        break;
      }
      retries++;
    }

    const durationMs = Date.now() - params.startedAt;
    let title = 'Presentation';
    try {
      const parsed = JSON.parse(jsonText) as { title?: string };
      if (parsed.title) title = parsed.title;
    } catch {
      // Keep default title
    }

    this.persistPipelineRun({
      runId: params.runId,
      conversationId: params.conversationId,
      skillId: params.skill.id,
      documentType: 'presentation',
      planJson: undefined,
      unitsJson: JSON.stringify([{ id: 'slides', title, status: 'ok', attempts: retries + 1 }]),
      status: 'ok',
      retries,
      promptTokens,
      outputTokens,
      durationMs,
    });

    return {
      runId: params.runId,
      content: jsonText,
      title,
      outputType: 'json',
      postAction: 'render_pptx',
      units: [
        {
          id: 'slides',
          title,
          status: 'ok',
          attempts: retries + 1,
          promptTokens,
          outputTokens,
          failureReasons: [],
        },
      ],
      retries,
      promptTokens,
      outputTokens,
      durationMs,
    };
  }

  private buildScreenPrompt(
    screen: ScreenPlanItem,
    classList: string,
    layoutChunk: string,
    rulesText: string,
  ): string {
    return [
      'You write ONE screen of a UI prototype.',
      `Output exactly one <section data-screen="${screen.id}" class="screen">...</section>.`,
      'No markdown fences, no text outside the section.',
      `Use only these classes: ${classList}.`,
      'No <style>, no <script>, no inline style="" attributes, no external URLs, and NO placeholders like [App Name], Lorem, or TODO.',
      `Screen: ${screen.title} - ${screen.purpose}. Layout: ${screen.layout}.`,
      `Must contain: ${screen.components.join(', ')}.`,
      'Include 5-8 rows of realistic sample data, one .empty state, and one .skeleton loading placeholder.',
      'Behaviour only through data-tab, data-tab-panel, data-open, data-close, data-filter.',
      layoutChunk,
      rulesText,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private buildDocumentSectionPrompt(
    outline: DocumentOutline,
    sec: DocumentOutlineSection,
    typeHint: string,
    blueprintHint: string,
  ): string {
    return [
      `Write ONLY one HTML section: <section class="spec-section"><h2>${sec.heading}</h2>...</section>.`,
      'No <!DOCTYPE>, no <html>, no <body>, no <style>, no <script>, no markdown code fences, and NO placeholder brackets like [Name] or TODO.',
      'Use only these HTML elements/classes: <section class="spec-section">, <h2>, <h3>, <p>, <ul>, <ol>, <ul class="checklist">, <table class="spec-table">, <div class="callout">, <pre class="code-block"><code>.',
      `Document Title: ${outline.title} (Type: ${outline.type}).`,
      `Section Purpose: ${sec.purpose || sec.heading}. Requested blocks: ${sec.blocks.join(', ')}.`,
      typeHint,
      blueprintHint,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  private validateDocumentSection(
    rawHtml: string,
    completion: { outputCut: boolean; promptTruncated: boolean },
  ): { valid: boolean; cleanedHtml: string; reasons: string[] } {
    const reasons: string[] = [];
    if (completion.outputCut) reasons.push('output_cut');
    if (completion.promptTruncated) reasons.push('prompt_truncated');

    const cleanedHtml = stripCodeFences(rawHtml).trim();
    if (!/<[a-z]/i.test(cleanedHtml)) reasons.push('no_html_tags');
    if (cleanedHtml.length < 120) reasons.push(`length ${cleanedHtml.length} < 120`);
    if (PLACEHOLDER_REGEX.test(cleanedHtml)) reasons.push('placeholder_leaked');

    return {
      valid: reasons.length === 0,
      cleanedHtml,
      reasons,
    };
  }

  private normalizeScreenPlan(rawJson: string, userQuery: string): ScreenPlan {
    try {
      const parsed = JSON.parse(stripCodeFences(rawJson)) as Partial<ScreenPlan>;
      const rawScreens = Array.isArray(parsed.screens) ? parsed.screens : [];
      const seen = new Set<string>();
      const screens: ScreenPlanItem[] = [];

      for (const s of rawScreens.slice(0, 8)) {
        const title = String(s?.title || '').trim() || `Screen ${screens.length + 1}`;
        let id = String(s?.id || title)
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-|-$/g, '');
        if (!id) id = `screen-${screens.length + 1}`;
        if (seen.has(id)) id = `${id}-${screens.length + 1}`;
        seen.add(id);

        const layout: ScreenLayoutType = ALLOWED_LAYOUTS.has(s?.layout as ScreenLayoutType)
          ? (s!.layout as ScreenLayoutType)
          : 'dashboard';
        screens.push({
          id,
          title,
          purpose: String(s?.purpose || title).trim(),
          layout,
          components: Array.isArray(s?.components) && s.components.length > 0
            ? s.components.map((c) => String(c))
            : ['header', 'cards', 'empty-state'],
        });
      }

      if (screens.length > 0) {
        return {
          appName: String(parsed.appName || '').trim() || 'Interactive Prototype',
          navigation: ALLOWED_NAVS.has(parsed.navigation as NavigationStyle)
            ? (parsed.navigation as NavigationStyle)
            : 'sidebar',
          screens,
        };
      }
    } catch {
      // Fallback below
    }

    return {
      appName: userQuery.slice(0, 48).trim() || 'Interactive Prototype',
      navigation: 'sidebar',
      screens: [
        {
          id: 'overview',
          title: 'Overview',
          purpose: 'Primary summary dashboard',
          layout: 'dashboard',
          components: ['kpi-cards', 'summary-table', 'empty-state'],
        },
        {
          id: 'records',
          title: 'Records',
          purpose: 'Browse and filter items',
          layout: 'table',
          components: ['search-input', 'data-table', 'empty-state'],
        },
        {
          id: 'settings',
          title: 'Settings',
          purpose: 'Application preferences',
          layout: 'settings',
          components: ['tabs', 'form-controls', 'modal'],
        },
      ],
    };
  }

  private normalizeDocumentOutline(
    rawJson: string,
    fallbackType: DocumentTypeHint,
    userQuery: string,
  ): DocumentOutline {
    try {
      const parsed = JSON.parse(stripCodeFences(rawJson)) as Partial<DocumentOutline>;
      const sections = Array.isArray(parsed.sections)
        ? parsed.sections
            .filter((s) => s && (s.heading || s.id))
            .slice(0, 8)
            .map((s, idx) => ({
              id: String(s.id || `sec-${idx + 1}`),
              heading: String(s.heading || `Section ${idx + 1}`),
              purpose: s.purpose ? String(s.purpose) : undefined,
              blocks: Array.isArray(s.blocks) && s.blocks.length > 0
                ? s.blocks
                : (['prose'] as DocumentOutlineSection['blocks']),
            }))
        : [];
      if (sections.length > 0) {
        return {
          title: String(parsed.title || userQuery.slice(0, 60)).trim(),
          type: parsed.type ?? fallbackType,
          sections,
        };
      }
    } catch {
      // Fallback below
    }
    return {
      title: userQuery.slice(0, 60).trim() || 'Document',
      type: fallbackType,
      sections: [
        { id: 'summary', heading: 'Executive Summary', blocks: ['prose', 'list'] },
        { id: 'details', heading: 'Details & Structure', blocks: ['prose', 'table'] },
        { id: 'next-steps', heading: 'Recommendations', blocks: ['checklist'] },
      ],
    };
  }

  private parsePaletteInput(rawJson: string): DesignPaletteInput {
    try {
      const p = JSON.parse(stripCodeFences(rawJson)) as Partial<DesignPaletteInput>;
      return {
        paperLight: p.paperLight || '#F7F9FB',
        paperDark: p.paperDark || '#0F172A',
        inkLight: p.inkLight || '#111827',
        inkDark: p.inkDark || '#F1F5F9',
        accentLight: p.accentLight || '#2563EB',
        accentDark: p.accentDark || '#60A5FA',
        secondaryLight: p.secondaryLight,
        secondaryDark: p.secondaryDark,
        dangerLight: p.dangerLight,
        dangerDark: p.dangerDark,
      };
    } catch {
      return {
        paperLight: '#F7F9FB',
        paperDark: '#0F172A',
        inkLight: '#111827',
        inkDark: '#F1F5F9',
        accentLight: '#2563EB',
        accentDark: '#60A5FA',
      };
    }
  }

  private tryRenderWireframeFromJson(rawJson: string, fallbackBrand: string): string {
    try {
      const parsed = JSON.parse(stripCodeFences(rawJson)) as Partial<WireframeSpec>;
      return renderWireframe({
        variant: parsed.variant === 'topnav' ? 'topnav' : 'sidebar',
        brand: parsed.brand || fallbackBrand,
        primaryAction: parsed.primaryAction || 'New item',
        nav: Array.isArray(parsed.nav) && parsed.nav.length > 0 ? parsed.nav : ['Overview', 'Items', 'Settings'],
        activeNav: typeof parsed.activeNav === 'number' ? parsed.activeNav : 0,
        topbar: Array.isArray(parsed.topbar) ? parsed.topbar : ['Workspace', 'Filter'],
        cards: Array.isArray(parsed.cards) && parsed.cards.length > 0
          ? parsed.cards
          : [{ title: 'Primary View', text: 'Key items and status metrics' }],
        footer: parsed.footer,
        panel: parsed.panel,
        mobile: parsed.mobile ?? { title: fallbackBrand, footer: 'Home · Search · Settings' },
        modal: parsed.modal,
      });
    } catch {
      return renderWireframe({
        variant: 'sidebar',
        brand: fallbackBrand,
        primaryAction: 'Create',
        nav: ['Overview', 'Activity', 'Settings'],
        activeNav: 0,
        topbar: ['Overview', 'Search'],
        cards: [{ title: 'Primary Workspace', text: 'Core metrics and recent entries' }],
        mobile: { title: fallbackBrand, footer: 'Home · List · Settings' },
      });
    }
  }

  private buildCbseBlueprintHint(userQuery: string): string {
    const preset = this.skillLoader.loadPreset<CbseBlueprintPreset>(
      'document',
      'cbse_blueprint',
    );
    if (!preset) return '';
    const marksMatch = /\b(30|60|100)\s*marks?\b/i.exec(userQuery);
    const key = marksMatch ? marksMatch[1] : String(preset.defaultTotalMarks);
    const bp = preset.blueprints[key] ?? preset.blueprints[String(preset.defaultTotalMarks)];
    if (!bp) return '';
    const summary = bp.sections
      .map((s) => `Section ${s.id} (${s.name}): ${s.total} Marks`)
      .join('; ');
    return `CBSE Blueprint (${key} Marks, ${bp.duration}): ${summary}. Marks across all questions must sum exactly to ${key}.`;
  }

  private inferDocumentType(query: string): DocumentTypeHint {
    const q = (query || '').toLowerCase();
    if (/\b(presentation|slides|ppt|pptx|powerpoint|deck)\b/i.test(q)) return 'presentation';
    if (/\b(cbse|question\s+paper|exam\s+paper)\b/i.test(q)) return 'question_paper';
    if (/\b(meeting\s+notes|meeting\s+minutes|standup|transcript)\b/i.test(q)) return 'meeting_notes';
    if (/\b(design\s+spec|visual\s+design|design\s+system|ux\s+spec)\b/i.test(q)) return 'design_spec';
    return 'report';
  }

  private isValidPresentationJson(jsonText: string): boolean {
    try {
      const p = JSON.parse(jsonText) as { title?: unknown; slides?: unknown };
      return Boolean(p?.title && Array.isArray(p.slides) && p.slides.length > 0);
    } catch {
      return false;
    }
  }

  private esc(s: string): string {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private async runVisionQaPass(
    assembledHtml: string,
    plan: ScreenPlan,
    screensById: Record<string, string>,
    classList: string,
    rulesText: string,
    userQuery: string,
  ): Promise<{ fixed: boolean; promptTokens: number; outputTokens: number }> {
    let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
    try {
      const executablePath = [
        process.env.PUPPETEER_EXECUTABLE_PATH,
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/usr/bin/google-chrome',
      ].find((p): p is string => Boolean(p && fs.existsSync(p)));

      browser = await puppeteer.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 800 });
      await page.setContent(assembledHtml, { waitUntil: 'load' });
      const pngBase64 = (await page.screenshot({ encoding: 'base64' })) as string;
      await page.close();

      const issues = await this.ollamaService.critiqueScreenshot(pngBase64);
      const highIssues = issues.filter((i) => i.severity === 'high');
      if (highIssues.length === 0) {
        return { fixed: false, promptTokens: 0, outputTokens: 0 };
      }

      const targetScreen = plan.screens[0];
      const layoutChunk = this.skillLoader.loadLayoutPattern(
        'ui_prototype',
        targetScreen.layout,
      );
      const issueSummary = highIssues
        .map((i) => `- [${i.area}] ${i.description} -> Fix: ${i.fix}`)
        .join('\n');

      const fixRes = await this.ollamaService.completeDetailed({
        model: MODEL_ROLES.coder,
        temperature: 0.1,
        numCtx: 8192,
        numPredict: 3000,
        repeatPenalty: 1.0,
        think: false,
        priority: GpuPriority.INTERACTIVE,
        timeoutMs: 240_000,
        label: `ui-vision-fix:${targetScreen.id}`,
        messages: [
          {
            role: 'system',
            content: this.buildScreenPrompt(
              targetScreen,
              classList,
              layoutChunk,
              rulesText,
            ),
          },
          {
            role: 'user',
            content: `App: ${plan.appName}. Request: ${userQuery}\nVisual QA found layout issues:\n${issueSummary}\nRegenerate <section data-screen="${targetScreen.id}" class="screen">...</section> fixing those visual defects.`,
          },
        ],
      });

      const recheck = validateUiScreen(targetScreen, fixRes.text, fixRes);
      if (recheck.valid) {
        screensById[targetScreen.id] = recheck.cleanedHtml;
        return {
          fixed: true,
          promptTokens: fixRes.promptTokens ?? 0,
          outputTokens: fixRes.outputTokens ?? 0,
        };
      }
      return {
        fixed: false,
        promptTokens: fixRes.promptTokens ?? 0,
        outputTokens: fixRes.outputTokens ?? 0,
      };
    } catch (err) {
      this.logger.warn(
        `Vision QA pass skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
      return { fixed: false, promptTokens: 0, outputTokens: 0 };
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }

  private persistPipelineRun(row: {
    runId: string;
    conversationId?: string;
    skillId: string;
    documentType?: string;
    planJson?: string;
    unitsJson: string;
    status: string;
    retries: number;
    promptTokens: number;
    outputTokens: number;
    durationMs: number;
  }): void {
    if (!this.databaseService) return;
    try {
      const db = this.databaseService.getDb();
      db.prepare(`
        INSERT INTO pipeline_runs (
          id, conversation_id, skill_id, document_type, plan_json, units_json,
          status, retries, prompt_tokens, output_tokens, duration_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        row.runId,
        row.conversationId ?? null,
        row.skillId,
        row.documentType ?? null,
        row.planJson ?? null,
        row.unitsJson,
        row.status,
        row.retries,
        row.promptTokens,
        row.outputTokens,
        row.durationMs,
      );
    } catch (err) {
      this.logger.warn(
        `Failed to persist pipeline_run ${row.runId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
