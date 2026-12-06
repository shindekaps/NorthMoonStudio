import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Query,
  Res,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import * as fs from 'node:fs';
import { DocumentsService, type UploadedFileType } from './documents.service';

/**
 * Manages RAG knowledge base documents: listing, vector stats, PDF/text ingestion,
 * semantic search testing, saved PDF downloads, and deletion under `/api/documents`.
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

  /** Serves the stored original PDF file for a knowledge base document. */
  @Get(':id/file')
  downloadFile(
    @Param('id') id: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ) {
    const file = this.documentsService.getDocumentFile(id);
    res.setHeader('Content-Type', 'application/pdf');
    const disp = download === '1' || download === 'true' ? 'attachment' : 'inline';
    res.setHeader('Content-Disposition', `${disp}; filename="${file.name}"`);
    fs.createReadStream(file.filePath).pipe(res);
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
