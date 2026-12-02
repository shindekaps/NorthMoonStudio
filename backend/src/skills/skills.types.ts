export type SkillOutputType =
  | 'text'
  | 'markdown'
  | 'html'
  | 'json'
  | 'image_prompt';

export type SkillPostAction =
  | 'none'
  | 'render_pdf'
  | 'render_docx'
  | 'render_pptx'
  | 'send_to_comfyui';

export interface SkillFrontmatter {
  id: string;
  name: string;
  description: string;
  examples: string[];
  output_type: SkillOutputType;
  post_action: SkillPostAction;
  template?: string;
  model?: string;
  multi_step: boolean;
  version: number;
  enabled: boolean;
}

export interface Skill extends SkillFrontmatter {
  prompt: string;
  hash: string;
}
