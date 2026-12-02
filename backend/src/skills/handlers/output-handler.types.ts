import type { Skill, SkillPostAction } from '../skills.types';

export interface HandlerContext {
  userId?: string;
}

export interface HandlerResult {
  type: 'text' | 'file';
  text?: string;
  url?: string;
  mime?: string;
  fileName?: string;
}

export interface SkillOutputHandler {
  readonly name: SkillPostAction;
  handle(
    content: string,
    skill: Skill,
    ctx: HandlerContext,
  ): Promise<HandlerResult>;
}
