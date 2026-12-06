export type ImageIntent = 'generate' | 'edit' | 'describe' | 'unsure';
export type ImageEditStrategy = 'new' | 'tweak' | 'edit' | 'transform' | 'upscale';

export interface CodeTransformCommand {
  op:
    | 'rotate'
    | 'flip_h'
    | 'flip_v'
    | 'grayscale'
    | 'blur'
    | 'sharpen'
    | 'brighten'
    | 'darken'
    | 'resize';
  degrees?: number;
  width?: number;
  height?: number;
}

const DESCRIBE_OR_DATA_READ =
  /^\s*(what|who|where|when|why|how\s+many|read|extract|describe|explain|ocr|transcribe|list|identify|summarize|analyze|analyse|parse|check|verify)\b/i;

const DATA_FORMAT_OR_TEXT_TARGET =
  /\b(text|ocr|table|numbers?|totals?|sum|data|csv|json|markdown|code|invoice|receipt|marksheet|score|grades?|document|doc|pdf|docx|summary|transcript)\b/i;

const TEXT_CONVERSION_TARGET =
  /\b(convert|turn|export|format|make)\s+(?:it|this|the\s+(?:image|table|text|data))?\s*into\s+(?:text|csv|json|markdown|table|pdf|doc|docx)\b|\bconvert\s+to\s+(?:text|csv|json|markdown|table|pdf|doc|docx)\b/i;

const VISUAL_STYLE_TARGET =
  /\b(pixel(?:\s*(?:art|style))?|anime|cartoon|watercolor|oil\s+painting|pencil\s+sketch|sketch|cyberpunk|ghibli|comic|3d\s+render|illustration|vintage|retro|sepia|(?:19)?(?:70|80|90)s\s+(?:style|film|portrait|look))\b/i;

const VISUAL_TRANSFORM_ACTION =
  /\b(rotate|flip|crop|resize|blur|sharpen|brighten|darken|grayscale|black\s+and\s+white|b&w|monochrome|upscale|remove\s+(?:the\s+)?background)\b/i;

const VISUAL_SCENE_EDIT =
  /\b(add|remove|erase|replace|put|place|change|make|turn|convert|transform|restyle|recolou?r|colori[sz]e)\b[\s\S]*\b(image|photo|pic(?:ture)?|portrait|background|foreground|sky|shirt|hat|glasses|sunglasses|face|hair|person|cat|dog|panda|animal|object|style|night|day|sunset|sunrise|darker|lighter|brighter|colour|color)\b/i;

const NEW_IMAGE_EXPLICIT =
  /\b(new\s+(?:image|picture|photo)|another\s+(?:image|one)|from\s+scratch|different\s+(?:image|scene)|generate\s+a\s+new)\b/i;

/**
 * Classifies an incoming user turn involving images before OCR runs.
 *
 * Defaults to `'describe'` whenever the user wants to read, extract, transcribe,
 * calculate, or convert image data into text/tables/documents so Vision OCR never gets skipped.
 * Only classifies as `'edit'` for clear visual pixel/style/object edits.
 */
export function classifyImageIntent(
  message: string,
  hasAttachedImage: boolean,
  hasRecentImage: boolean,
): ImageIntent {
  const trimmed = (message || '').trim();
  if (!trimmed) {
    return hasAttachedImage ? 'describe' : 'generate';
  }
  if (!hasAttachedImage && !hasRecentImage) {
    return 'generate';
  }
  if (NEW_IMAGE_EXPLICIT.test(trimmed)) {
    return 'generate';
  }

  const hasStyleOrTransform =
    VISUAL_STYLE_TARGET.test(trimmed) || VISUAL_TRANSFORM_ACTION.test(trimmed);
  const hasDataOrReadIntent =
    DESCRIBE_OR_DATA_READ.test(trimmed) ||
    DATA_FORMAT_OR_TEXT_TARGET.test(trimmed) ||
    TEXT_CONVERSION_TARGET.test(trimmed);

  // Always preserve OCR/vision reading for text/table/data prompts unless an explicit visual style/transform is requested
  if (hasDataOrReadIntent && !hasStyleOrTransform) {
    return 'describe';
  }

  const isVisualEdit = hasStyleOrTransform || VISUAL_SCENE_EDIT.test(trimmed);

  if (hasAttachedImage) {
    if (isVisualEdit) return 'edit';
    // Safe default for attached images without explicit visual-edit phrasing: read/analyze them
    return 'describe';
  }

  // Follow-up against a previously generated/uploaded image in the conversation
  if (hasRecentImage && isVisualEdit) {
    return 'edit';
  }
  return 'unsure';
}

/**
 * Detects purely geometric/filter image edits that can run deterministically in
 * Pillow without running diffusion (rotate/flip/grayscale/blur/sharpen/brightness/resize).
 */
export function detectCodeTransform(message: string): CodeTransformCommand | null {
  const lower = (message || '').toLowerCase();

  const rotMatch = /\brotate\b(?:\s+by)?\s*(-?\d+)\s*(?:deg|degrees?)?\b/i.exec(lower);
  if (rotMatch) {
    const degrees = Number(rotMatch[1]);
    if (Number.isFinite(degrees) && degrees !== 0) {
      return { op: 'rotate', degrees };
    }
  }
  if (/\bflip\s+(?:horizontally|left\s+to\s+right|mirror)\b/i.test(lower)) {
    return { op: 'flip_h' };
  }
  if (/\bflip\s+(?:vertically|upside\s+down)\b/i.test(lower)) {
    return { op: 'flip_v' };
  }
  const resizeMatch = /\bresize\b(?:\s+to)?\s*(\d{2,4})\s*[x×]\s*(\d{2,4})\b/i.exec(lower);
  if (resizeMatch) {
    return {
      op: 'resize',
      width: Number(resizeMatch[1]),
      height: Number(resizeMatch[2]),
    };
  }
  if (
    /\b(make\s+(?:it\s+)?(?:grayscale|black\s+and\s+white|b&w|monochrome)|convert\s+to\s+(?:grayscale|black\s+and\s+white))\b/i.test(
      lower,
    )
  ) {
    return { op: 'grayscale' };
  }
  if (/\b(make\s+(?:it\s+)?blurry|blur\s+(?:the\s+)?image)\b/i.test(lower)) {
    return { op: 'blur' };
  }
  if (/\bsharpen\s+(?:the\s+)?image\b/i.test(lower)) {
    return { op: 'sharpen' };
  }
  if (/\b(brighten|make\s+(?:it\s+)?brighter)\b/i.test(lower)) {
    return { op: 'brighten' };
  }
  if (/\b(darken|make\s+(?:it\s+)?darker)\b/i.test(lower)) {
    return { op: 'darken' };
  }
  return null;
}

export const IMAGE_EDIT_PLAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    strategy: {
      type: 'string',
      enum: ['tweak', 'edit', 'new'],
    },
    editedPrompt: { type: 'string' },
    denoise: { type: 'number' },
    changeSummary: { type: 'string' },
  },
  required: ['strategy', 'editedPrompt', 'denoise', 'changeSummary'],
};

/**
 * Returns true when an edit adds, removes, or changes a local object/region in the image
 * (which requires masked `SetLatentNoiseMask` inpainting rather than unmasked global img2img).
 */
export function isLocalMaskedEditRequest(message: string): boolean {
  const clean = (message || '').trim();
  if (!clean) return false;
  if (VISUAL_STYLE_TARGET.test(clean) && !/\b(add|put|place|remove|erase)\b/i.test(clean)) {
    return false;
  }
  return /\b(add\s+(?:a|an|one(?:\s+more)?|another|two|some)|put\s+(?:a|an)|place\s+(?:a|an)|remove|erase|replace|change\s+(?:the\s+)?(?:shirt|hat|background|sky|hair|dress|eyes)|in\s+(?:the\s+)?(?:current|attached)\s+image)\b/i.test(
    clean,
  );
}
