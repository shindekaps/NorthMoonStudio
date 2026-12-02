import { z } from 'zod';

export const SKILL_ID_REGEX = /^[a-z0-9_-]{2,64}$/;

export const SkillOutputTypeEnum = z.enum([
  'text',
  'markdown',
  'html',
  'json',
  'image_prompt',
]);

export const SkillPostActionEnum = z.enum([
  'none',
  'render_pdf',
  'render_docx',
  'render_pptx',
  'send_to_comfyui',
]);

export const SkillFrontmatterSchema = z.object({
  id: z
    .string({ error: 'id is required and must be a string' })
    .regex(
      SKILL_ID_REGEX,
      'id must match ^[a-z0-9_-]{2,64}$ (lowercase alphanumeric, _ or -)',
    ),
  name: z
    .string({ error: 'name is required and must be a string' })
    .trim()
    .min(1, 'name must not be empty'),
  description: z
    .string({ error: 'description is required and must be a string' })
    .trim()
    .min(1, 'description must not be empty')
    .max(500, 'description must be at most 500 characters'),
  examples: z
    .array(
      z.string().trim().min(1, 'each example must be a non-empty string'),
      { error: 'examples must be an array of strings' },
    )
    .min(1, 'examples must contain at least 1 entry')
    .max(20, 'examples must contain at most 20 entries'),
  output_type: SkillOutputTypeEnum,
  post_action: SkillPostActionEnum,
  template: z.string().trim().min(1, 'template must not be empty').optional(),
  model: z.string().trim().min(1, 'model must not be empty').optional(),
  multi_step: z.boolean().optional().default(false),
  version: z.number().int().positive().optional().default(1),
  enabled: z.boolean().optional().default(true),
});

export type ParsedSkillFrontmatter = z.infer<typeof SkillFrontmatterSchema>;
