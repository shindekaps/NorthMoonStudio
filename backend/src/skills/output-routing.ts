import type { Skill, SkillPostAction } from './skills.types';

export type DocumentIntentTriState = 'yes' | 'no' | 'unsure';
export type ResolvedDocumentIntent = 'yes' | 'no';

const VERB =
  /\b(create|generate|make|write|draft|prepare|export|build|convert|turn)\b/i;
const NOUN =
  /\b(document|doc|report|pdf|docx|word\s+file|presentation|slides|ppt|pptx|question\s+paper|spec(?:ification)?\s+(?:document|pdf))\b/i;

const FOLLOW_UP_REF =
  /\b(above|this|that|it|previous|last\s+(?:answer|response|message|summary))\b/i;

const QUESTION_LEAD =
  /^\s*(what|why|how|when|where|who|which|explain|describe|list|tell\s+me)\b/i;

const AMBIGUOUS_SPEC_NOUN =
  /\b(spec(?:ification)?|design\s+system|meeting\s+notes|minutes|summary|report|question\s+paper|deck)\b/i;

/**
 * Deterministic check for whether a user prompt explicitly asks to generate a
 * downloadable document (`'yes'`), clearly does not (`'no'`), or mentions a
 * document noun ambiguously (`'unsure'`, resolved by the router model).
 */
export function wantsDocument(msg: string): DocumentIntentTriState {
  const trimmed = (msg || '').trim();
  if (!trimmed) return 'no';
  if (/^\/pdf\b/i.test(trimmed)) return 'yes';

  const hasVerb = VERB.test(trimmed);
  const hasNoun = NOUN.test(trimmed);

  if (hasVerb && hasNoun) return 'yes';
  if (hasNoun) return 'unsure';
  return 'no';
}

/**
 * Detects short follow-up requests asking to convert the previous assistant
 * answer into a file (e.g. "Make a PDF of the above", "turn that into a doc").
 */
export function isFollowUpDocumentConversion(msg: string): boolean {
  const trimmed = (msg || '').trim();
  if (!trimmed) return false;
  if (/^\/pdf\s*$/i.test(trimmed)) return true;

  const wordCount = trimmed.split(/\s+/).length;
  return (
    wordCount <= 16 &&
    VERB.test(trimmed) &&
    NOUN.test(trimmed) &&
    FOLLOW_UP_REF.test(trimmed)
  );
}

/**
 * Infers the requested output handler from explicit document format keywords.
 */
export function detectRequestedPostAction(msg: string): SkillPostAction {
  const lower = (msg || '').toLowerCase();
  if (/\b(pptx|ppt|powerpoint|presentation|slides)\b/i.test(lower)) {
    return 'render_pptx';
  }
  if (/\b(docx|word\s+file)\b/i.test(lower)) {
    return 'render_docx';
  }
  return 'render_pdf';
}

/**
 * Returns true when a non-document-explicit prompt still asks to draft/generate
 * a spec or structured deliverable (so chat replies can end with the document offer).
 */
export function isAmbiguousDocumentOfferCandidate(msg: string): boolean {
  const trimmed = (msg || '').trim();
  if (!trimmed || QUESTION_LEAD.test(trimmed)) return false;
  return (
    (VERB.test(trimmed) && AMBIGUOUS_SPEC_NOUN.test(trimmed)) ||
    /^\s*(design\s+spec|visual\s+design\s+spec)\b/i.test(trimmed)
  );
}

export interface HtmlArtifactDetection {
  isArtifact: boolean;
  html: string;
  isFullDocument: boolean;
}

/**
 * Determines whether a response should be saved as an HTML artifact file rather
 * than printed inline in chat (Section 13.4).
 */
export function detectHtmlArtifact(
  raw: string,
  skill?: Skill | null,
): HtmlArtifactDetection {
  const text = (raw || '').trim();
  if (!text) {
    return { isArtifact: false, html: '', isFullDocument: false };
  }

  const isHtmlSkill =
    skill?.output?.default === 'html_file' || skill?.id === 'ui_prototype';
  const hasFullHtmlMarkers =
    /<!doctype\s+html/i.test(text) ||
    /<html[\s>]/i.test(text) ||
    /<section\b[^>]*\bdata-screen=/i.test(text);

  const fencedHtmlMatch = /```html\s*\r?\n([\s\S]*?)```/i.exec(text);
  const fencedLines = fencedHtmlMatch
    ? fencedHtmlMatch[1].trim().split(/\r?\n/).length
    : 0;
  const hasLongFencedHtml = fencedLines > 30;

  const isArtifact = isHtmlSkill || hasFullHtmlMarkers || hasLongFencedHtml;
  if (!isArtifact) {
    return { isArtifact: false, html: text, isFullDocument: false };
  }

  let extracted = text;
  const exactFence = /^```[a-zA-Z0-9_-]*\s*\r?\n([\s\S]*?)\s*```$/.exec(text);
  if (exactFence) {
    extracted = exactFence[1].trim();
  } else if (fencedHtmlMatch) {
    extracted = fencedHtmlMatch[1].trim();
  }

  const docMatch = /(<!doctype\s+html[\s\S]*<\/html>|<html[\s>][\s\S]*<\/html>)/i.exec(
    extracted,
  );
  if (docMatch) {
    extracted = docMatch[1].trim();
  }

  const isFullDocument =
    /<!doctype\s+html/i.test(extracted) || /<html[\s>]/i.test(extracted);

  return {
    isArtifact: true,
    html: extracted,
    isFullDocument,
  };
}

/**
 * Wraps an HTML fragment (such as a `<section data-screen="...">` block) in a
 * minimal self-contained HTML5 document so preview/download endpoints always serve valid HTML.
 */
export function wrapHtmlFragmentIfNeeded(html: string, title = 'UI Prototype'): string {
  if (/<!doctype\s+html/i.test(html) || /<html[\s>]/i.test(html)) {
    return html;
  }
  const safeTitle = title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body>
${html}
</body>
</html>`;
}

export type RevisionIntentTriState = 'revise' | 'new' | 'unsure';
export type ResolvedRevisionIntent = 'revise' | 'new';

const EXPLICIT_NEW_ARTIFACT =
  /\b(new\s+(?:document|doc|report|pdf|docx|presentation|slides|prototype|app|ui|design|screen|image|picture)|from\s+scratch|start\s+over|brand\s+new|create\s+another|different\s+(?:document|app|prototype|design|topic))\b/i;

const REVISION_VERBS =
  /\b(change|update|modify|edit|revise|fix|improve|adjust|tweak|refine|shorten|expand|lengthen|add|remove|delete|drop|replace|rename|move|reorder|switch|make\s+(?:it|the|this))\b/i;

const REVISION_TARGETS =
  /\b(title|cover|heading|section|screen|tab|sidebar|topbar|navbar|bottom\s*tabs?|navigation|footer|header|table|card|button|modal|chart|colou?r|palette|theme|font|tone|formal|casual|shorter|longer|slide|version|current|above|this|that)\b/i;

/**
 * Deterministic check (Section 16.2) deciding before `wantsDocument()` whether the
 * user wants to revise an active artifact or start a new one.
 */
export function classifyRevisionIntent(
  msg: string,
  hasActiveArtifact: boolean,
): RevisionIntentTriState {
  if (!hasActiveArtifact) return 'new';
  const trimmed = (msg || '').trim();
  if (!trimmed) return 'new';

  if (EXPLICIT_NEW_ARTIFACT.test(trimmed)) {
    return 'new';
  }
  if (QUESTION_LEAD.test(trimmed) && !REVISION_VERBS.test(trimmed)) {
    return 'new';
  }
  if (REVISION_VERBS.test(trimmed) && (REVISION_TARGETS.test(trimmed) || trimmed.split(/\s+/).length <= 14)) {
    return 'revise';
  }
  return 'unsure';
}
