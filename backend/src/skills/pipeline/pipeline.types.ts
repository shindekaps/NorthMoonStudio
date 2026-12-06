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
  sourceState?: Record<string, unknown>;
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

export const WIREFRAME_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    variant: { type: 'string', enum: ['sidebar', 'topnav'] },
    brand: { type: 'string' },
    primaryAction: { type: 'string' },
    nav: { type: 'array', items: { type: 'string' } },
    activeNav: { type: 'number' },
    topbar: { type: 'array', items: { type: 'string' } },
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['title', 'text'],
      },
    },
    footer: { type: 'string' },
    panel: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        cards: { type: 'array', items: { type: 'string' } },
      },
      required: ['title', 'cards'],
    },
    mobile: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        footer: { type: 'string' },
      },
      required: ['title', 'footer'],
    },
    modal: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
        cancel: { type: 'string' },
        confirm: { type: 'string' },
      },
      required: ['title', 'body', 'cancel', 'confirm'],
    },
  },
  required: ['variant', 'brand', 'nav', 'cards'],
};

export interface DocumentEditOp {
  op: 'rewrite' | 'insert_after' | 'delete' | 'move' | 'replace_text';
  sectionId: string;
  heading?: string;
  afterSectionId?: string;
  instruction?: string;
  find?: string;
  replace?: string;
}

export interface DocumentEditPlan {
  scope: 'text' | 'section' | 'global_palette' | 'global_tone' | 'title';
  newTitle?: string;
  changeSummary: string;
  edits: DocumentEditOp[];
}

export const DOCUMENT_EDIT_PLAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    scope: {
      type: 'string',
      enum: ['text', 'section', 'global_palette', 'global_tone', 'title'],
    },
    newTitle: { type: 'string' },
    changeSummary: { type: 'string' },
    edits: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: {
            type: 'string',
            enum: ['rewrite', 'insert_after', 'delete', 'move', 'replace_text'],
          },
          sectionId: { type: 'string' },
          heading: { type: 'string' },
          afterSectionId: { type: 'string' },
          instruction: { type: 'string' },
          find: { type: 'string' },
          replace: { type: 'string' },
        },
        required: ['op', 'sectionId'],
      },
    },
  },
  required: ['scope', 'changeSummary', 'edits'],
};

export interface UiEditOp {
  op: 'rewrite' | 'add' | 'delete' | 'move';
  screenId: string;
  title?: string;
  purpose?: string;
  layout?: ScreenLayoutType;
  components?: string[];
  instruction?: string;
}

export interface UiEditPlan {
  scope: 'screen' | 'navigation' | 'app_name';
  appName?: string;
  navigation?: NavigationStyle;
  changeSummary: string;
  edits: UiEditOp[];
}

export const UI_EDIT_PLAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    scope: { type: 'string', enum: ['screen', 'navigation', 'app_name'] },
    appName: { type: 'string' },
    navigation: { type: 'string', enum: ['sidebar', 'topbar', 'bottom-tabs'] },
    changeSummary: { type: 'string' },
    edits: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['rewrite', 'add', 'delete', 'move'] },
          screenId: { type: 'string' },
          title: { type: 'string' },
          purpose: { type: 'string' },
          layout: {
            type: 'string',
            enum: ['dashboard', 'list-detail', 'form', 'table', 'empty-state', 'settings'],
          },
          components: { type: 'array', items: { type: 'string' } },
          instruction: { type: 'string' },
        },
        required: ['op', 'screenId'],
      },
    },
  },
  required: ['scope', 'changeSummary', 'edits'],
};
