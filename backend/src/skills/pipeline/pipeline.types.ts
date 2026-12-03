import type { DocumentTypeHint } from '../skill-router.service';
import type { SkillOutputType, SkillPostAction } from '../skills.types';
import type { DocumentThemeName } from '../handlers/output-handler.types';

export type ScreenLayoutType =
  | 'dashboard'
  | 'list-detail'
  | 'form'
  | 'table'
  | 'empty-state'
  | 'settings';

export type NavigationStyle = 'sidebar' | 'topbar' | 'bottom-tabs';

export interface ScreenPlanItem {
  id: string;
  title: string;
  purpose: string;
  layout: ScreenLayoutType;
  components: string[];
}

export interface ScreenPlan {
  appName: string;
  navigation: NavigationStyle;
  screens: ScreenPlanItem[];
}

export type DocumentBlockType =
  | 'prose'
  | 'table'
  | 'list'
  | 'checklist'
  | 'code'
  | 'wireframe'
  | 'callout';

export interface DocumentOutlineSection {
  id: string;
  heading: string;
  purpose?: string;
  blocks: DocumentBlockType[];
}

export interface DocumentOutline {
  title: string;
  type: DocumentTypeHint;
  sections: DocumentOutlineSection[];
}

export interface PipelineUnitTelemetry {
  id: string;
  title: string;
  status: 'ok' | 'repaired' | 'failed';
  attempts: number;
  promptTokens: number;
  outputTokens: number;
  failureReasons: string[];
}

export interface PipelineProgressEvent {
  stage: 'plan' | 'screen' | 'repair' | 'outline' | 'section' | 'assemble';
  done: number;
  total: number;
  message: string;
}

export interface PipelineRunResult {
  runId: string;
  content: string;
  title: string;
  outputType: SkillOutputType;
  postAction: SkillPostAction;
  theme?: DocumentThemeName;
  tokensCss?: string;
  injectedChunks?: string[];
  units: PipelineUnitTelemetry[];
  retries: number;
  promptTokens: number;
  outputTokens: number;
  durationMs: number;
}

export const SCREEN_PLAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    appName: { type: 'string' },
    navigation: { type: 'string', enum: ['sidebar', 'topbar', 'bottom-tabs'] },
    screens: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          purpose: { type: 'string' },
          layout: {
            type: 'string',
            enum: ['dashboard', 'list-detail', 'form', 'table', 'empty-state', 'settings'],
          },
          components: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'title', 'layout', 'components'],
      },
    },
  },
  required: ['appName', 'navigation', 'screens'],
};

export const DOCUMENT_OUTLINE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    type: {
      type: 'string',
      enum: ['report', 'meeting_notes', 'design_spec', 'question_paper', 'presentation'],
    },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          heading: { type: 'string' },
          purpose: { type: 'string' },
          blocks: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['prose', 'table', 'list', 'checklist', 'code', 'wireframe', 'callout'],
            },
          },
        },
        required: ['id', 'heading', 'blocks'],
      },
    },
  },
  required: ['title', 'type', 'sections'],
};

export const PALETTE_HUES_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    paperLight: { type: 'string' },
    paperDark: { type: 'string' },
    inkLight: { type: 'string' },
    inkDark: { type: 'string' },
    accentLight: { type: 'string' },
    accentDark: { type: 'string' },
    secondaryLight: { type: 'string' },
    secondaryDark: { type: 'string' },
    dangerLight: { type: 'string' },
    dangerDark: { type: 'string' },
  },
  required: ['paperLight', 'paperDark', 'inkLight', 'inkDark', 'accentLight', 'accentDark'],
};

export const PRESENTATION_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    slides: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          layout: { type: 'string' },
          title: { type: 'string' },
          bullets: { type: 'array', items: { type: 'string' } },
          notes: { type: 'string' },
        },
        required: ['title', 'bullets'],
      },
    },
  },
  required: ['title', 'slides'],
};
