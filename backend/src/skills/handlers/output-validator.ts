import sanitizeHtml from 'sanitize-html';
import type { Skill } from '../skills.types';

export class OutputValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OutputValidationError';
  }
}

export function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const exact = /^```[a-zA-Z0-9_-]*\s*([\s\S]*?)\s*```$/.exec(trimmed);
  if (exact) return exact[1].trim();

  const embedded = /```(?:html|json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  return embedded ? embedded[1].trim() : trimmed;
}

function extractHtmlFragment(raw: string): string {
  const unfenced = stripCodeFences(raw);
  const startMatch = /<[a-zA-Z!]/.exec(unfenced);
  if (!startMatch) return unfenced;

  let html = unfenced.slice(startMatch.index);
  const closeRegex =
    /<\/(?:section|div|table|header|footer|article|main|aside|pre|ol|ul|p|h[1-6]|html|body)\s*>/gi;
  let lastEnd = -1;
  let m: RegExpExecArray | null;
  while ((m = closeRegex.exec(html)) !== null) {
    lastEnd = m.index + m[0].length;
  }
  if (lastEnd !== -1) {
    html = html.slice(0, lastEnd);
  }
  return html.trim();
}

function isExternalUrl(value: string): boolean {
  const trimmed = value.trim().toLowerCase();
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('//')
  );
}

export function validateAndNormalizeOutput(raw: string, skill: Skill): string {
  const cleaned = stripCodeFences(raw);

  if (skill.output_type === 'json' || skill.output_type === 'image_prompt') {
    try {
      const parsed = JSON.parse(cleaned);
      return JSON.stringify(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new OutputValidationError(
        `Expected valid JSON for output_type "${skill.output_type}": ${msg}`,
      );
    }
  }

  if (skill.output_type === 'html') {
    const htmlFragment = extractHtmlFragment(raw);
    if (!/<[a-z][a-z0-9]*[\s>]/i.test(htmlFragment)) {
      throw new OutputValidationError(
        'Expected HTML content for output_type "html", but no HTML tags were found.',
      );
    }
    if (skill.id === 'ui_prototype' && skill.post_action === 'none') {
      // Rendered in a sandboxed iframe on the frontend
      return htmlFragment;
    }

    return sanitizeHtml(htmlFragment, {
      allowedTags: sanitizeHtml.defaults.allowedTags.concat([
        'img',
        'h1',
        'h2',
        'h3',
        'h4',
        'section',
        'header',
        'footer',
        'article',
        'aside',
        'main',
        'figure',
        'figcaption',
      ]),
      allowedAttributes: {
        ...sanitizeHtml.defaults.allowedAttributes,
        '*': ['class', 'id', 'style'],
        ol: ['type', 'start'],
        a: ['href', 'name', 'target'],
        img: ['src', 'alt', 'width', 'height'],
      },
      disallowedTagsMode: 'discard',
      exclusiveFilter: (frame) => {
        if (frame.tag === 'script') return true;
        const href = frame.attribs?.href;
        const src = frame.attribs?.src;
        if (href && isExternalUrl(href)) return true;
        if (src && isExternalUrl(src)) return true;
        return false;
      },
    });
  }

  return raw.trim();
}
