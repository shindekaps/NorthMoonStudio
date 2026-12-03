import type { DocumentTypeHint } from '../skill-router.service';
import type { PipelineRunResult } from './pipeline.types';
import { PLACEHOLDER_REGEX } from './ui-prototype-shell';

export interface BenchmarkPromptCase {
  id: string;
  skillId: 'ui_prototype' | 'document';
  documentType?: DocumentTypeHint;
  prompt: string;
  expectedMinUnits: number;
}

export interface BenchmarkRunMetrics {
  id: string;
  unitsPlanned: number;
  unitsOkOrRepaired: number;
  placeholdersLeaked: number;
  retries: number;
  promptTokens: number;
  outputTokens: number;
  durationMs: number;
}

/**
 * 10 fixed prompts (Section 11) for measuring pipeline reliability across changes:
 * screens/sections planned vs produced, leaked placeholders, retries, and time.
 */
export const BENCHMARK_PROMPTS: BenchmarkPromptCase[] = [
  {
    id: 'fintech-dashboard-ui',
    skillId: 'ui_prototype',
    prompt: 'Design an interactive fintech treasury dashboard prototype with accounts, transactions, transfers, and settings screens.',
    expectedMinUnits: 4,
  },
  {
    id: 'notes-app-ui',
    skillId: 'ui_prototype',
    prompt: 'Build an interactive markdown notes app prototype with folders, search, editor detail, and archived empty state.',
    expectedMinUnits: 4,
  },
  {
    id: 'ecommerce-admin-ui',
    skillId: 'ui_prototype',
    prompt: 'Create a clickable e-commerce admin prototype with orders table, inventory, product form, and store settings.',
    expectedMinUnits: 4,
  },
  {
    id: 'mobile-habit-tracker-ui',
    skillId: 'ui_prototype',
    prompt: 'Design the screens for a mobile-only habit tracker using bottom-tabs navigation.',
    expectedMinUnits: 4,
  },
  {
    id: 'clinic-portal-ui',
    skillId: 'ui_prototype',
    prompt: 'Build a patient portal UI prototype with appointments, lab results, messages, and profile settings.',
    expectedMinUnits: 4,
  },
  {
    id: 'fitness-design-spec-pdf',
    skillId: 'document',
    documentType: 'design_spec',
    prompt: 'Create a visual design specification document PDF for a mobile fitness tracker app.',
    expectedMinUnits: 4,
  },
  {
    id: 'saas-design-spec-pdf',
    skillId: 'document',
    documentType: 'design_spec',
    prompt: 'Generate a formal design system specification PDF for a B2B analytics web app.',
    expectedMinUnits: 4,
  },
  {
    id: 'cbse-science-30-pdf',
    skillId: 'document',
    documentType: 'question_paper',
    prompt: 'Create a 30 marks CBSE Class 7 Science question paper PDF on Electric Current and Its Effects.',
    expectedMinUnits: 4,
  },
  {
    id: 'sprint-meeting-notes-pdf',
    skillId: 'document',
    documentType: 'meeting_notes',
    prompt: 'Prepare a structured meeting minutes PDF covering Q3 API migration decisions, owners, due dates, and open risks.',
    expectedMinUnits: 3,
  },
  {
    id: 'startup-pitch-pptx',
    skillId: 'document',
    documentType: 'presentation',
    prompt: 'Make a 6-slide PowerPoint presentation deck for a local-first AI developer workspace.',
    expectedMinUnits: 1,
  },
];

/** Extracts Section 11 benchmark metrics from a completed `PipelineRunResult`. */
export function evaluatePipelineMetrics(
  caseId: string,
  result: PipelineRunResult,
): BenchmarkRunMetrics {
  const placeholderMatches = result.content.match(
    new RegExp(PLACEHOLDER_REGEX.source, 'gi'),
  );
  return {
    id: caseId,
    unitsPlanned: result.units.length,
    unitsOkOrRepaired: result.units.filter((u) => u.status !== 'failed').length,
    placeholdersLeaked: placeholderMatches ? placeholderMatches.length : 0,
    retries: result.retries,
    promptTokens: result.promptTokens,
    outputTokens: result.outputTokens,
    durationMs: result.durationMs,
  };
}
