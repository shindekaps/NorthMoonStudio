import { Module } from '@nestjs/common';
import { DocumentsService } from './documents.service';
import { DocumentsController } from './documents.controller';
import { VectorStoreService } from './vector-store.service';
import { PdfExtractorService } from './pdf-extractor.service';

/**
 * Feature module for PDF/text ingestion, Vision OCR fallback, and LanceDB vector search.
 */
@Module({
  controllers: [DocumentsController],
  providers: [DocumentsService, VectorStoreService, PdfExtractorService],
  exports: [DocumentsService, VectorStoreService, PdfExtractorService],
})
export class DocumentsModule {}
