import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface StoredOutputFile {
  id: string;
  fileName: string;
  filePath: string;
  mime: string;
  ownerId?: string;
  sizeBytes?: number;
}

const SAFE_FILE_ID_REGEX = /^[a-f0-9-]{36}\.[a-z0-9]{2,8}$/i;

const EXT_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  html: 'text/html; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
};

@Injectable()
export class OutputFilesService {
  readonly outputsDir = (() => {
    if (process.env.OUTPUTS_DIR) {
      return path.resolve(process.cwd(), process.env.OUTPUTS_DIR);
    }
    const direct = path.resolve(process.cwd(), 'outputs');
    if (fs.existsSync(direct)) return direct;
    const nested = path.resolve(process.cwd(), 'backend', 'outputs');
    return fs.existsSync(nested) ? nested : direct;
  })();
  private readonly registry = new Map<string, StoredOutputFile>();

  saveFile(
    buffer: Buffer,
    ext: string,
    mime: string,
    ownerId?: string,
  ): StoredOutputFile {
    if (!fs.existsSync(this.outputsDir)) {
      fs.mkdirSync(this.outputsDir, { recursive: true });
    }

    const cleanExt = ext.replace(/^\./, '').toLowerCase();
    const id = `${randomUUID()}.${cleanExt}`;
    const filePath = path.resolve(this.outputsDir, id);

    fs.writeFileSync(filePath, buffer);
    if (ownerId) {
      fs.writeFileSync(
        `${filePath}.meta.json`,
        JSON.stringify({ mime, ownerId }),
        'utf8',
      );
    }

    const entry: StoredOutputFile = {
      id,
      fileName: id,
      filePath,
      mime,
      ownerId,
      sizeBytes: buffer.length,
    };
    this.registry.set(id, entry);
    return entry;
  }

  getFileForUser(id: string, requesterId?: string): StoredOutputFile {
    if (!SAFE_FILE_ID_REGEX.test(id)) {
      throw new NotFoundException('File not found');
    }

    let entry = this.registry.get(id);
    if (!entry) {
      const baseDir = path.resolve(this.outputsDir);
      const filePath = path.resolve(baseDir, id);
      if (
        !filePath.startsWith(baseDir + path.sep) ||
        !fs.existsSync(filePath)
      ) {
        throw new NotFoundException('File not found');
      }

      const ext = path.extname(id).replace(/^\./, '').toLowerCase();
      let mime = EXT_TO_MIME[ext] || 'application/octet-stream';
      let ownerId: string | undefined;

      const metaPath = `${filePath}.meta.json`;
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
            mime?: string;
            ownerId?: string;
          };
          if (meta.mime) mime = meta.mime;
          if (meta.ownerId) ownerId = meta.ownerId;
        } catch {
          // Ignore corrupt metadata sidecar
        }
      }

      entry = {
        id,
        fileName: id,
        filePath,
        mime,
        ownerId,
      };
      this.registry.set(id, entry);
    }

    if (!fs.existsSync(entry.filePath)) {
      throw new NotFoundException('File not found');
    }

    if (entry.ownerId && entry.ownerId !== requesterId) {
      throw new ForbiddenException('You do not have access to this file');
    }

    return entry;
  }
}
