import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import matter from 'gray-matter';
import { SkillFrontmatterSchema } from './skill.schema';
import type { Skill } from './skills.types';

export class SkillValidationError extends Error {
  constructor(public readonly errors: string[]) {
    super(`Skill validation failed:\n- ${errors.join('\n- ')}`);
    this.name = 'SkillValidationError';
  }
}

export interface SkillParseOptions {
  /** Expected folder name; if provided, `id` must match it. */
  folderName?: string;
  /** Directory containing `<template>.html` files; if provided, `template` must exist there. */
  templatesDir?: string;
}

@Injectable()
export class SkillParser {
  parse(raw: string, options: SkillParseOptions = {}): Skill {
    const hash = createHash('sha256').update(raw, 'utf8').digest('hex');

    let parsed: matter.GrayMatterFile<string>;
    try {
      parsed = matter(raw);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new SkillValidationError([`Invalid YAML front matter: ${message}`]);
    }

    const errors: string[] = [];
    const result = SkillFrontmatterSchema.safeParse(parsed.data);

    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = issue.path.length > 0 ? issue.path.join('.') : 'frontmatter';
        errors.push(`${field}: ${issue.message}`);
      }
    }

    const prompt = parsed.content.trim();
    if (!prompt) {
      errors.push('body: system prompt body must not be empty');
    }

    if (result.success) {
      if (options.folderName && result.data.id !== options.folderName) {
        errors.push(
          `id: "${result.data.id}" must equal folder name "${options.folderName}"`,
        );
      }

      if (result.data.template && options.templatesDir) {
        const templatePath = path.join(
          options.templatesDir,
          `${result.data.template}.html`,
        );
        if (!fs.existsSync(templatePath)) {
          errors.push(
            `template: "${result.data.template}.html" does not exist in ${options.templatesDir}`,
          );
        }
      }
    }

    if (errors.length > 0) {
      throw new SkillValidationError(errors);
    }

    // Safe to assert because result.success is true when errors.length === 0
    const data = result.data!;
    const resolvedPostAction =
      data.post_action ?? data.output?.on_document_request ?? 'none';
    const resolvedOutput = data.output ?? {
      default: data.id === 'ui_prototype' ? ('html_file' as const) : ('chat' as const),
      on_document_request: resolvedPostAction,
    };

    return {
      ...data,
      post_action: resolvedPostAction,
      output: resolvedOutput,
      prompt,
      hash,
    };
  }
}
