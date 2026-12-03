import { describe, expect, it } from 'vitest';
import {
  detectHtmlArtifact,
  detectRequestedPostAction,
  isAmbiguousDocumentOfferCandidate,
  isFollowUpDocumentConversion,
  wantsDocument,
} from './output-routing';

describe('output-routing', () => {
  it('detects explicit document intent deterministically', () => {
    expect(wantsDocument('Create a document for the design spec of a fitness app')).toBe('yes');
    expect(wantsDocument('Make a PDF of the above')).toBe('yes');
    expect(wantsDocument('/pdf summarize this')).toBe('yes');
    expect(wantsDocument('What goes in a design document?')).toBe('unsure');
    expect(wantsDocument('What should a visual design spec contain?')).toBe('no');
    expect(wantsDocument('Generate a visual design spec for a fitness app')).toBe('no');
    expect(wantsDocument('Summarize this text')).toBe('no');
  });

  it('detects follow-up document conversions and requested formats', () => {
    expect(isFollowUpDocumentConversion('Make a PDF of the above')).toBe(true);
    expect(isFollowUpDocumentConversion('turn that into a document')).toBe(true);
    expect(isFollowUpDocumentConversion('Create a document for the design spec of a fitness app')).toBe(false);

    expect(detectRequestedPostAction('make a pdf of the above')).toBe('render_pdf');
    expect(detectRequestedPostAction('export this as a docx word file')).toBe('render_docx');
    expect(detectRequestedPostAction('make a powerpoint presentation of this')).toBe('render_pptx');
  });

  it('flags ambiguous spec generation requests for the document offer', () => {
    expect(isAmbiguousDocumentOfferCandidate('Generate a visual design spec for a fitness app')).toBe(true);
    expect(isAmbiguousDocumentOfferCandidate('What should a visual design spec contain?')).toBe(false);
  });

  it('keeps short fenced HTML snippets inline and promotes full/long HTML to artifacts', () => {
    const shortSnippet = [
      'Here is a button:',
      '```html',
      '<button class="btn">Click</button>',
      '```',
    ].join('\n');
    expect(detectHtmlArtifact(shortSnippet).isArtifact).toBe(false);

    const longBody = Array.from({ length: 35 }, (_, i) => `  <div>Line ${i}</div>`).join('\n');
    const longSnippet = `\`\`\`html\n<div>\n${longBody}\n</div>\n\`\`\``;
    const longDetected = detectHtmlArtifact(longSnippet);
    expect(longDetected.isArtifact).toBe(true);
    expect(longDetected.isFullDocument).toBe(false);

    const fullDoc = '<!DOCTYPE html><html><body><h1>App</h1></body></html>';
    const fullDetected = detectHtmlArtifact(fullDoc);
    expect(fullDetected.isArtifact).toBe(true);
    expect(fullDetected.isFullDocument).toBe(true);
  });
});
