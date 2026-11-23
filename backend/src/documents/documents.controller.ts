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
