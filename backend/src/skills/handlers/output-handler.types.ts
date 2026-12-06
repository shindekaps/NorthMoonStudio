import type { ResolvedDocumentIntent } from '../output-routing';
import type { Skill, SkillPostAction } from '../skills.types';

export type DocumentThemeName = 'formal' | 'clean' | 'compact';

export interface HandlerContext {
  userId?: string;
  documentIntent?: ResolvedDocumentIntent;
  overridePostAction?: SkillPostAction;
  title?: string;
  theme?: DocumentThemeName;
  tokensCss?: string;
}

export interface HandlerResult {
  type: 'text' | 'file';
  text?: string;
  url?: string;
  mime?: string;
  fileName?: string;
  sizeBytes?: number;
}

export interface SkillOutputHandler {
  readonly name: SkillPostAction;
  handle(
    content: string,
    skill: Skill,
    ctx: HandlerContext,
  ): Promise<HandlerResult>;
}
