import { Body, Controller, Get, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import * as path from 'path';
import { PdfGenerationService } from './pdf-generation.service';
import type { GeneratePdfDto } from './pdf-generation.types';

/**
 * REST endpoints for compiling Markdown/HTML into PDFs and serving generated PDF files.
 */
@Controller('api/pdf')
export class PdfGenerationController {
  constructor(private readonly pdfGenerationService: PdfGenerationService) {}

  @Post('generate')
  generatePdf(@Body() dto: GeneratePdfDto) {
    return this.pdfGenerationService.generatePdf(dto);
  }

  @Get('file/:filename')
  servePdf(
    @Param('filename') filename: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ) {
    const filePath = this.pdfGenerationService.getPdfFilePath(filename);
    if (!filePath) {
      throw new NotFoundException('Generated PDF not found');
    }
    res.setHeader('Content-Type', 'application/pdf');
    if (download === '1' || download === 'true') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${path.basename(filePath)}"`,
      );
    }
    return res.sendFile(filePath);
  }
}
