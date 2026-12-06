import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SkillParser, SkillValidationError } from './skill.parser';
import { SKILL_ID_REGEX } from './skill.schema';
import { SkillSyncService } from './skill-sync.service';
import { SkillVectorService } from './skill-vector.service';

interface UploadedSkillFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

const MAX_SKILL_FILE_BYTES = 100 * 1024; // 100 KB

@Controller('api/admin/skills')
export class SkillsAdminController {
  private readonly duplicateThreshold = Number(
    process.env.SKILL_DUPLICATE_THRESHOLD ?? 0.9,
  );

  constructor(
    private readonly parser: SkillParser,
    private readonly syncService: SkillSyncService,
    private readonly vectorService: SkillVectorService,
  ) {}

  /** Validates `id` against `SKILL_ID_REGEX` and ensures the resolved path stays inside `skillsDir`. */
  resolveSafeSkillDir(id: string): string {
    if (!SKILL_ID_REGEX.test(id)) {
      throw new BadRequestException(
        `Invalid skill id "${id}": must match ${SKILL_ID_REGEX.source}`,
      );
    }
    const baseDir = path.resolve(this.syncService.skillsDir);
    const targetDir = path.resolve(baseDir, id);
    if (
      targetDir === baseDir ||
      !targetDir.startsWith(baseDir + path.sep)
    ) {
      throw new BadRequestException('Invalid skill path');
    }
    return targetDir;
  }

  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_SKILL_FILE_BYTES },
    }),
  )
  async uploadSkill(
    @UploadedFile() file: UploadedSkillFile | undefined,
    @Query('force') force?: string,
    @Query('overwrite') overwrite?: string,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    if (!file.originalname.toLowerCase().endsWith('.md')) {
      throw new BadRequestException('Only .md files are allowed');
    }
    if (file.size > MAX_SKILL_FILE_BYTES) {
      throw new BadRequestException('File exceeds 100 KB limit');
    }

    const raw = file.buffer.toString('utf8');
    let skill;
    try {
      skill = this.parser.parse(raw, {
        templatesDir: fs.existsSync(this.syncService.templatesDir)
          ? this.syncService.templatesDir
          : undefined,
      });
    } catch (err) {
      if (err instanceof SkillValidationError) {
        throw new BadRequestException({
          message: 'Skill validation failed',
          errors: err.errors,
        });
      }
      throw err;
    }

    const targetDir = this.resolveSafeSkillDir(skill.id);
    const targetFile = path.join(targetDir, 'SKILL.md');

    if (fs.existsSync(targetFile) && overwrite !== 'true') {
      throw new ConflictException({
        status: 'already_exists',
        id: skill.id,
        message: `Skill "${skill.id}" already exists. Pass ?overwrite=true to replace it.`,
      });
    }

    if (force !== 'true') {
      const similar = await this.vectorService.findSimilarSkill(
        skill.description,
        this.duplicateThreshold,
      );
      if (similar && similar.skillId !== skill.id) {
        throw new ConflictException({
          status: 'possible_duplicate',
          existingId: similar.skillId,
          score: similar.score,
        });
      }
    }

    fs.mkdirSync(targetDir, { recursive: true });
    const tmpFile = path.join(targetDir, `.SKILL.md.tmp-${Date.now()}`);
    fs.writeFileSync(tmpFile, raw, 'utf8');
    fs.renameSync(tmpFile, targetFile);

    const summary = await this.syncService.syncAll();
    return { status: 'ok', id: skill.id, sync: summary };
  }

  @Get()
  async listSkills() {
    const indexed = await this.vectorService.listSkills();
    const indexedIds = new Set(indexed.map((i) => i.id));

    return this.syncService.getAllSkills().map((s) => ({
      id: s.id,
      name: s.name,
      enabled: s.enabled,
      version: s.version,
      hash: s.hash,
      indexed: indexedIds.has(s.id),
    }));
  }

  @Get(':id')
  getSkill(@Param('id') id: string) {
    this.resolveSafeSkillDir(id);
    const skill = this.syncService.getSkill(id);
    if (!skill) {
      throw new NotFoundException(`Skill "${id}" not found`);
    }
    return skill;
  }

  @Delete(':id')
  async deleteSkill(@Param('id') id: string) {
    const targetDir = this.resolveSafeSkillDir(id);
    if (!fs.existsSync(targetDir)) {
      throw new NotFoundException(`Skill "${id}" not found`);
    }
    fs.rmSync(targetDir, { recursive: true, force: true });
    const summary = await this.syncService.syncAll();
    return { status: 'deleted', id, sync: summary };
  }

  @Post('resync')
  async resync() {
    const summary = await this.syncService.syncAll();
    return { status: 'ok', sync: summary };
  }
}
