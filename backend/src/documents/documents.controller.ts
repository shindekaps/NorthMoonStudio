import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DocumentsService, type UploadedFileType } from './documents.service';

/**
 * Manages RAG knowledge base documents: listing, vector stats, PDF/text ingestion,
 * semantic search testing, and deletion under `/api/documents`.
 */
@Controller('api/documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  /** Returns all indexed document metadata records from SQLite. */
  @Get()
  getAll() {
    return this.documentsService.getAll();
  }

  /** Returns live vector store counts and embedding configuration stats. */
  @Get('stats')
  getStats() {
    return this.documentsService.getStats();
  }

  /** Indexes a pasted Markdown or plain-text note directly into LanceDB. */
  @Post('text')
  addTextDocument(@Body() body: { title: string; content: string }) {
    return this.documentsService.processAndSaveText(body.title, body.content);
  }

  /** Uploads and indexes a PDF file (using Vision OCR fallback for scanned pages). */
  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  uploadFile(@UploadedFile() file: UploadedFileType) {
    return this.documentsService.processAndSavePdf(file);
  }

  /** Deletes a document's SQLite metadata and purges its vectors from LanceDB. */
  @Delete(':id')
  async delete(@Param('id') id: string) {
    await this.documentsService.delete(id);
    return { success: true, id };
  }

  /** Executes a semantic vector similarity search across indexed document chunks. */
  @Post('search')
  search(@Body() body: { query: string }) {
    return this.documentsService.search(body.query);
  }
}
