import { Module } from '@nestjs/common';
import { DocumentsService } from './documents.service';
import { DocumentsController } from './documents.controller';
import { VectorStoreService } from './vector-store.service';

@Module({
  controllers: [DocumentsController],
  providers: [DocumentsService, VectorStoreService],
  exports: [DocumentsService, VectorStoreService],
})
export class DocumentsModule {}
