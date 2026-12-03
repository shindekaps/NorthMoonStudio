import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SkillParser, SkillValidationError } from './skill.parser';

const VALID_SKILL_MD = `---
id: ux_design_doc
name: UX Design Document
description: Create UX design documents for web and mobile apps.
examples:
  - design a UX document for a food delivery app
  - create a user flow spec for checkout
output_type: html
post_action: render_pdf
template: modern
model: qwen3:14b
multi_step: false
version: 1
enabled: true
---
You are a senior UX architect. Produce a structured UX design document.
`;

describe('SkillParser', () => {
  let parser: SkillParser;
  let tempDir: string;

  beforeEach(() => {
    parser = new SkillParser();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-parser-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('parses a valid SKILL.md and computes SHA-256 hash', () => {
    const skill = parser.parse(VALID_SKILL_MD);

    expect(skill.id).toBe('ux_design_doc');
    expect(skill.name).toBe('UX Design Document');
    expect(skill.description).toBe(
      'Create UX design documents for web and mobile apps.',
    );
    expect(skill.examples).toHaveLength(2);
    expect(skill.output_type).toBe('html');
    expect(skill.post_action).toBe('render_pdf');
    expect(skill.template).toBe('modern');
    expect(skill.model).toBe('qwen3:14b');
    expect(skill.multi_step).toBe(false);
    expect(skill.version).toBe(1);
    expect(skill.enabled).toBe(true);
    expect(skill.prompt).toBe(
      'You are a senior UX architect. Produce a structured UX design document.',
    );
    expect(skill.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('applies defaults for optional fields (multi_step, version, enabled)', () => {
    const minimal = `---
id: summarize
name: Summarize
description: Summarize long text concisely.
examples:
  - summarize this article
output_type: markdown
post_action: none
---
Summarize the user's text clearly.
`;
    const skill = parser.parse(minimal);
    expect(skill.multi_step).toBe(false);
    expect(skill.version).toBe(1);
    expect(skill.enabled).toBe(true);
    expect(skill.template).toBeUndefined();
    expect(skill.model).toBeUndefined();
  });

  it('rejects invalid id format and mismatched folderName', () => {
    const badId = VALID_SKILL_MD.replace('id: ux_design_doc', 'id: UX Design!');
    expect(() => parser.parse(badId)).toThrowError(SkillValidationError);

    expect(() =>
      parser.parse(VALID_SKILL_MD, { folderName: 'other_folder' }),
    ).toThrowError(/must equal folder name "other_folder"/);
  });

  it('rejects empty body, missing description, >500 char description, and invalid enums', () => {
    const longDesc = 'a'.repeat(501);
    const invalid = `---
id: bad_skill
name: Bad Skill
description: ${longDesc}
examples: []
output_type: pdf
post_action: magic
---
   
`;
    try {
      parser.parse(invalid);
      expect.unreachable('Expected SkillValidationError');
    } catch (err) {
      expect(err).toBeInstanceOf(SkillValidationError);
      const validationErr = err as SkillValidationError;
      expect(validationErr.errors.some((e) => e.includes('description'))).toBe(
        true,
      );
      expect(validationErr.errors.some((e) => e.includes('examples'))).toBe(
        true,
      );
      expect(validationErr.errors.some((e) => e.includes('output_type'))).toBe(
        true,
      );
      expect(validationErr.errors.some((e) => e.includes('post_action'))).toBe(
        true,
      );
      expect(validationErr.errors.some((e) => e.includes('body'))).toBe(true);
    }
  });

  it('validates template existence when templatesDir is provided', () => {
    expect(() =>
      parser.parse(VALID_SKILL_MD, { templatesDir: tempDir }),
    ).toThrowError(/modern\.html" does not exist/);

    fs.writeFileSync(path.join(tempDir, 'modern.html'), '<html>{{BODY}}</html>');
    const skill = parser.parse(VALID_SKILL_MD, { templatesDir: tempDir });
    expect(skill.template).toBe('modern');
  });

  it('parses output routing block and derives post_action when omitted', () => {
    const withOutput = `---
id: doc_skill
name: Document Skill
description: Generates documents on explicit request.
examples:
  - create a report
output_type: markdown
output:
  default: chat
  on_document_request: render_pdf
---
Write clean markdown.
`;
    const skill = parser.parse(withOutput);
    expect(skill.output).toEqual({
      default: 'chat',
      on_document_request: 'render_pdf',
    });
    expect(skill.post_action).toBe('render_pdf');
  });
});
