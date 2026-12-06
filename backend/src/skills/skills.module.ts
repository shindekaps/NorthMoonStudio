import { Module } from '@nestjs/common';
import { OllamaModule } from '../ollama/ollama.module';
import { ComfyUiStubHandler, StubImageService } from './handlers/comfyui-stub.handler';
import { NoneOutputHandler } from './handlers/none.handler';
import { OutputFilesService } from './handlers/output-files.service';
import { OutputHandlerRegistry } from './handlers/output-handler.registry';
import { RenderDocxHandler } from './handlers/render-docx.handler';
import { RenderPdfHandler } from './handlers/render-pdf.handler';
import { RenderPptxHandler } from './handlers/render-pptx.handler';
import { SkillsFilesController } from './handlers/skills-files.controller';
import { PipelineRunnerService } from './pipeline/pipeline-runner.service';
import { SkillLoaderService } from './pipeline/skill-loader.service';
import { SkillParser } from './skill.parser';
import { SkillRouterService } from './skill-router.service';
import { SkillSyncService } from './skill-sync.service';
import { SkillVectorService } from './skill-vector.service';
import { SkillsAdminController } from './skills-admin.controller';

@Module({
  imports: [OllamaModule],
  controllers: [SkillsAdminController, SkillsFilesController],
  providers: [
    SkillParser,
    SkillVectorService,
    SkillSyncService,
    SkillRouterService,
    SkillLoaderService,
    PipelineRunnerService,
    OutputFilesService,
    NoneOutputHandler,
    RenderPdfHandler,
    RenderDocxHandler,
    RenderPptxHandler,
    StubImageService,
    ComfyUiStubHandler,
    OutputHandlerRegistry,
  ],
  exports: [
    SkillParser,
    SkillVectorService,
    SkillSyncService,
    SkillRouterService,
    SkillLoaderService,
    PipelineRunnerService,
    OutputHandlerRegistry,
    OutputFilesService,
  ],
})
export class SkillsModule {}
