import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SkillParser } from '../skill.parser';
import type { Skill } from '../skills.types';
import { ComfyUiStubHandler, StubImageService } from './comfyui-stub.handler';
import { NoneOutputHandler } from './none.handler';
import { OutputFilesService } from './output-files.service';
import { OutputHandlerRegistry } from './output-handler.registry';
import { OutputValidationError } from './output-validator';
import { RenderDocxHandler } from './render-docx.handler';
import { RenderPdfHandler } from './render-pdf.handler';
import { RenderPptxHandler } from './render-pptx.handler';

const makeSkill = (overrides: Partial<Skill> = {}): Skill => ({
  id: 'test_skill',
  name: 'Test Skill',
  description: 'Test description',
  examples: ['example'],
  output_type: 'markdown',
  post_action: 'none',
  multi_step: false,
  version: 1,
  enabled: true,
  prompt: 'System prompt',
  hash: 'hash',
  ...overrides,
});

describe('OutputHandlerRegistry & Seed Skills', () => {
  let tempOutputsDir: string;
  let origOutputsDir: string | undefined;
  let filesService: OutputFilesService;
  let registry: OutputHandlerRegistry;

  beforeEach(() => {
    tempOutputsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-outputs-'));
    origOutputsDir = process.env.OUTPUTS_DIR;
    process.env.OUTPUTS_DIR = tempOutputsDir;

    filesService = new OutputFilesService();
    registry = new OutputHandlerRegistry(
      new NoneOutputHandler(),
      new RenderPdfHandler(filesService),
      new RenderDocxHandler(filesService),
      new RenderPptxHandler(filesService),
      new ComfyUiStubHandler(new StubImageService()),
      filesService,
    );
  });

  afterEach(() => {
    if (origOutputsDir === undefined) {
      delete process.env.OUTPUTS_DIR;
    } else {
      process.env.OUTPUTS_DIR = origOutputsDir;
    }
    fs.rmSync(tempOutputsDir, { recursive: true, force: true });
  });

  it('executes none handler for markdown text', async () => {
    const res = await registry.execute('# Hello', makeSkill());
    expect(res).toEqual({ type: 'text', text: '# Hello' });
  });

  it('sanitizes html scripts and external urls except for ui_prototype', async () => {
    const htmlSkill = makeSkill({
      id: 'ux_design_doc',
      output_type: 'html',
      post_action: 'none',
    });
    const sanitized = await registry.execute(
      '<div><h1>Title</h1><script>alert(1)</script><a href="https://evil.com">x</a><img src="https://evil.com/a.png"/></div>',
      htmlSkill,
    );
    expect(sanitized.text).toContain('<h1>Title</h1>');
    expect(sanitized.text).not.toContain('<script>');
    expect(sanitized.text).not.toContain('https://evil.com');

    const withTrailingProse = await registry.execute(
      'Here is your paper:\n<section class="exam-section"><p>Q1</p></section>\n\n---\n### Instructions for Converting to PDF\n1. Paste into .html',
      htmlSkill,
    );
    expect(withTrailingProse.text).toBe(
      '<section class="exam-section"><p>Q1</p></section>',
    );

    await expect(
      registry.execute('### Summary\nNo HTML tags here', htmlSkill),
    ).rejects.toThrowError(OutputValidationError);

    const uiProtoSkill = makeSkill({
      id: 'ui_prototype',
      output_type: 'html',
      post_action: 'none',
    });
    const unsanitized = await registry.execute(
      '<div><script>console.log("ok")</script></div>',
      uiProtoSkill,
    );
    expect(unsanitized.text).toContain('<script>');
  });

  it('throws OutputValidationError on invalid JSON and executes send_to_comfyui stub on valid JSON', async () => {
    const imgSkill = makeSkill({
      id: 'image_generation',
      output_type: 'image_prompt',
      post_action: 'send_to_comfyui',
    });

    await expect(registry.execute('not json', imgSkill)).rejects.toThrowError(
      OutputValidationError,
    );

    const ok = await registry.execute(
      '```json\n{"prompt":"a neon cat","width":1024,"height":1024}\n```',
      imgSkill,
    );
    expect(ok.type).toBe('text');
    expect(ok.text).toContain('queued_stub');
    expect(ok.text).toContain('a neon cat');
  });

  it('generates pptx file via render_pptx and enforces file ownership', async () => {
    const pptxSkill = makeSkill({
      id: 'presentation',
      output_type: 'json',
      post_action: 'render_pptx',
    });
    const res = await registry.execute(
      JSON.stringify({
        title: 'AI Demo',
        slides: [{ title: 'Intro', bullets: ['Fast', 'Local'] }],
      }),
      pptxSkill,
      { userId: 'user-1' },
    );

    expect(res.type).toBe('file');
    expect(res.fileName).toMatch(/\.pptx$/);
    expect(filesService.getFileForUser(res.fileName!, 'user-1').fileName).toBe(
      res.fileName,
    );
    expect(() =>
      filesService.getFileForUser(res.fileName!, 'user-2'),
    ).toThrowError(/do not have access/);

    // Simulate server restart with a fresh OutputFilesService instance
    const restartedFilesService = new OutputFilesService();
    expect(
      restartedFilesService.getFileForUser(res.fileName!, 'user-1').fileName,
    ).toBe(res.fileName);
    expect(() =>
      restartedFilesService.getFileForUser(res.fileName!, 'user-2'),
    ).toThrowError(/do not have access/);
  });

  it('parses all 3 consolidated seed skills cleanly against templates/', () => {
    const parser = new SkillParser();
    const skillsDir = path.resolve(process.cwd(), 'skills');
    const templatesDir = path.resolve(process.cwd(), 'templates');
    const folders = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    expect(folders).toEqual(['document', 'image_generation', 'ui_prototype']);
    for (const folder of folders) {
      const raw = fs.readFileSync(path.join(skillsDir, folder, 'SKILL.md'), 'utf8');
      const parsed = parser.parse(raw, { folderName: folder, templatesDir });
      expect(parsed.id).toBe(folder);
    }
  });

  it('respects documentIntent routing and saves html_file artifacts', async () => {
    const docSkill = makeSkill({
      id: 'general_document',
      output_type: 'markdown',
      post_action: 'render_pdf',
      output: { default: 'chat', on_document_request: 'render_pdf' },
    });

    const chatOnly = await registry.execute('# Answer in chat', docSkill, {
      documentIntent: 'no',
    });
    expect(chatOnly).toEqual({ type: 'text', text: '# Answer in chat' });

    const htmlSkill = makeSkill({
      id: 'ui_prototype',
      name: 'UI Prototype',
      output_type: 'html',
      post_action: 'none',
      output: { default: 'html_file', on_document_request: 'none' },
    });
    const htmlFile = await registry.execute(
      '<section data-screen="home"><h1>Dashboard</h1></section>',
      htmlSkill,
      { userId: 'u1', documentIntent: 'no', title: 'Habit Tracker' },
    );
    expect(htmlFile.type).toBe('file');
    expect(htmlFile.fileName).toMatch(/\.html$/);
    expect(htmlFile.mime).toBe('text/html; charset=utf-8');
    expect(htmlFile.sizeBytes).toBeGreaterThan(0);
    const saved = filesService.getFileForUser(htmlFile.fileName!, 'u1');
    const savedContent = fs.readFileSync(saved.filePath, 'utf8');
    expect(savedContent).toContain('<!DOCTYPE html>');
    expect(savedContent).toContain('data-screen="home"');
  });
});
