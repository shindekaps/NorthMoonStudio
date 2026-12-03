import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import * as fs from 'node:fs';
import { OutputFilesService } from './output-files.service';

@Controller('api/files')
export class SkillsFilesController {
  constructor(private readonly outputFilesService: OutputFilesService) {}

  @Get(':id')
  downloadFile(
    @Param('id') id: string,
    @Req() req: Request & { user?: { id?: string; sub?: string } },
    @Res() res: Response,
  ) {
    const requesterId =
      req.user?.id ??
      req.user?.sub ??
      (typeof req.headers['x-user-id'] === 'string'
        ? req.headers['x-user-id']
        : undefined);

    const file = this.outputFilesService.getFileForUser(id, requesterId);
    const isInlineHtml =
      file.mime.startsWith('text/html') && req.query?.inline === '1';
    const disposition =
      file.mime === 'application/pdf' || isInlineHtml ? 'inline' : 'attachment';
    if (isInlineHtml) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:;",
      );
    }
    res.setHeader('Content-Type', file.mime);
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${file.fileName}"`,
    );
    fs.createReadStream(file.filePath).pipe(res);
  }
}
