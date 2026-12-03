import { describe, expect, it } from 'vitest';
import {
  classifyImageIntent,
  detectCodeTransform,
  isLocalMaskedEditRequest,
} from './image-edit';
import { computeAdditionMaskBox } from '../ollama/ollama-vision.service';
import { classifyRevisionIntent } from '../skills/output-routing';
import {
  applyUniqueTextEdit,
  isAdviceOutput,
} from '../skills/pipeline/pipeline-runner.service';

describe('Image edit intent, code transforms, revision routing, and advice guard', () => {
  it('routes attached image edits and follow-up edits without breaking OCR/data reads', () => {
    expect(classifyImageIntent('convert to pixel style', true, false)).toBe('edit');
    expect(classifyImageIntent('I want to add one more red panda in the attached image', true, false)).toBe('edit');
    expect(classifyImageIntent('add one more red panda in current image', false, true)).toBe('edit');
    expect(isLocalMaskedEditRequest('I want to add one more red panda in the attached image')).toBe(true);
    expect(isLocalMaskedEditRequest('convert to pixel style')).toBe(false);
    expect(classifyImageIntent('what text is in this document?', true, false)).toBe('describe');
    expect(classifyImageIntent('extract the table and convert to csv', true, false)).toBe('describe');
    expect(classifyImageIntent('add up the numbers from this image', true, false)).toBe('describe');
    expect(classifyImageIntent('read the marksheet and add total marks', true, false)).toBe('describe');
    expect(classifyImageIntent('Please analyze the attached file(s).', true, false)).toBe('describe');
    expect(classifyImageIntent('generate a new image of a mountain', false, true)).toBe('generate');

    // Subject on right side [350..850] -> addition mask chooses open left half [20..380]
    const addBox = computeAdditionMaskBox({ x1: 350, y1: 250, x2: 850, y2: 890 });
    expect(addBox.x1).toBe(20);
    expect(addBox.x2).toBeLessThanOrEqual(480);
  });

  it('detects deterministic code transforms without triggering diffusion on style edits', () => {
    expect(detectCodeTransform('rotate 90 degrees')).toEqual({ op: 'rotate', degrees: 90 });
    expect(detectCodeTransform('make it black and white')).toEqual({ op: 'grayscale' });
    expect(detectCodeTransform('convert to pixel style')).toBeNull();
  });

  it('detects revise vs new artifact intent cleanly before wantsDocument()', () => {
    expect(classifyRevisionIntent('make the cover title shorter', true)).toBe('revise');
    expect(classifyRevisionIntent('add a settings screen', true)).toBe('revise');
    expect(classifyRevisionIntent('create a new document about Kubernetes', true)).toBe('new');
    expect(classifyRevisionIntent('change the sidebar to topbar', false)).toBe('new');
  });

  it('rejects external design tool advice unless user requested the tool, and patches unique text', () => {
    expect(
      isAdviceOutput(
        '<p>Consider using Figma or Sketch to draw your wireframes.</p>',
        'Design spec for fitness app',
      ),
    ).toBe(true);
    expect(
      isAdviceOutput(
        '<p>Export Figma tokens from the team library.</p>',
        'Design spec referencing Figma variables',
      ),
    ).toBe(false);

    expect(
      applyUniqueTextEdit('<section><h2>HabitFlow v1</h2><p>Overview</p></section>', 'HabitFlow v1', 'HabitFlow Pro'),
    ).toBe('<section><h2>HabitFlow Pro</h2><p>Overview</p></section>');
    expect(applyUniqueTextEdit('<p>dup dup</p>', 'dup', 'one')).toBeNull();
  });
});
