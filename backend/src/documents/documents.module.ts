import { Module } from '@nestjs/common';
import { ArtifactsController } from './artifacts.controller';
import { ArtifactsService } from './artifacts.service';
import { DocumentsService } from './documents.service';
import { DocumentsController } from './documents.controller';
import { VectorStoreService } from './vector-store.service';
import { PdfExtractorService } from './pdf-extractor.service';

/**
 * Feature module for PDF/text ingestion, Vision OCR fallback, LanceDB vector search,
 * and generated artifact preview/download persistence.
 */
@Module({
  controllers: [DocumentsController, ArtifactsController],
  providers: [
    DocumentsService,
    VectorStoreService,
    PdfExtractorService,
    ArtifactsService,
  ],
  exports: [
    DocumentsService,
    VectorStoreService,
    PdfExtractorService,
    ArtifactsService,
  ],
})
export class DocumentsModule {}
