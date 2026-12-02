import { Injectable } from '@nestjs/common';
import type { Skill } from '../skills.types';
import type {
  HandlerContext,
  HandlerResult,
  SkillOutputHandler,
} from './output-handler.types';

@Injectable()
export class NoneOutputHandler implements SkillOutputHandler {
  readonly name = 'none' as const;

  async handle(
    content: string,
    _skill: Skill,
    _ctx: HandlerContext,
  ): Promise<HandlerResult> {
    return { type: 'text', text: content };
  }
}
