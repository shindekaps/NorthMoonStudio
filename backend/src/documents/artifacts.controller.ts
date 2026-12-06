import { BadRequestException, Controller, Get, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import * as fs from 'node:fs';
import { ArtifactsService } from './artifacts.service';

@Controller('api/artifacts')
export class ArtifactsController {
  constructor(private readonly artifacts: ArtifactsService) {}

  /**
   * Serves sandbox-safe preview of an artifact.
   * HTML is served with a strict CSP blocking outbound requests and without `allow-same-origin`.
   */
  @Get(':id/preview')
  preview(@Param('id') id: string, @Res() res: Response) {
    const record = this.artifacts.getArtifact(id);
    this.artifacts.markOpened(id);

    if (record.kind === 'html' || record.mime.startsWith('text/html')) {
      const html = this.artifacts.readHtml(id);
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:;",
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.type('text/html; charset=utf-8').send(html);
      return;
    }

    if (record.mime === 'application/pdf' || record.mime.startsWith('image/')) {
      res.setHeader('Content-Type', record.mime);
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${record.name}"`,
      );
      fs.createReadStream(record.path).pipe(res);
      return;
    }

    res.setHeader('Content-Type', record.mime);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${record.name}"`,
    );
    fs.createReadStream(record.path).pipe(res);
  }

  /** Returns raw source code for HTML artifacts so the Code tab can display/copy it safely. */
  @Get(':id/code')
  getCode(@Param('id') id: string) {
    const record = this.artifacts.getArtifact(id);
    const code =
      record.kind === 'html' || record.mime.startsWith('text/html')
        ? this.artifacts.readHtml(id)
        : '';
    return {
      id: record.id,
      name: record.name,
      kind: record.kind,
      mime: record.mime,
      size: record.size,
      version: record.currentVersion,
      code,
    };
  }

  /** Forces attachment download for any artifact kind. */
  @Get(':id/download')
  download(@Param('id') id: string, @Res() res: Response) {
    const record = this.artifacts.getArtifact(id);
    res.setHeader('Content-Type', record.mime);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${record.name}"`,
    );
    fs.createReadStream(record.path).pipe(res);
  }

  /** Lists saved versions for an artifact sorted newest first. */
  @Get(':id/versions')
  listVersions(@Param('id') id: string) {
    const record = this.artifacts.getArtifact(id);
    return {
      artifactId: record.id,
      currentVersion: record.currentVersion,
      versions: this.artifacts.listVersions(id),
    };
  }

  /** Restores a previous saved version of an artifact as the active head version. */
  @Post(':id/restore/:version')
  restoreVersion(@Param('id') id: string, @Param('version') versionParam: string) {
    const version = Number(versionParam);
    if (!Number.isInteger(version) || version < 1) {
      throw new BadRequestException('Invalid version number');
    }
    const updated = this.artifacts.restoreVersion(id, version);
    return {
      artifact: updated,
      versions: this.artifacts.listVersions(id),
    };
  }

  /** Records when a user clicks/opens a file card in the UI (and sets active artifact). */
  @Post(':id/open')
  markOpened(@Param('id') id: string) {
    this.artifacts.getArtifact(id);
    this.artifacts.markOpened(id);
    return { ok: true };
  }
}
