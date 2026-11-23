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

@Controller('api/documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Get()
  getAll() {
    return this.documentsService.getAll();
  }

  @Get('stats')
  getStats() {
    return this.documentsService.getStats();
  }

  @Post('text')
  addTextDocument(@Body() body: { title: string; content: string }) {
    return this.documentsService.processAndSaveText(body.title, body.content);
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  uploadFile(@UploadedFile() file: UploadedFileType) {
    return this.documentsService.processAndSavePdf(file);
  }

  @Delete(':id')
  async delete(@Param('id') id: string) {
    await this.documentsService.delete(id);
    return { success: true, id };
  }

  @Post('search')
  search(@Body() body: { query: string }) {
    return this.documentsService.search(body.query);
  }
}
