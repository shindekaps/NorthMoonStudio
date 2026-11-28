import { Injectable } from '@nestjs/common';
import { DocumentsService } from '../documents/documents.service';
import type { ChatAttachmentDto, StoredAttachmentMeta } from './chat.types';

export interface ExtractedAttachmentsResult {
  images: string[];
  textContexts: string[];
  storedMetadata: StoredAttachmentMeta[];
}

/**
 * Extracts ephemeral per-message context from chat attachments (images, PDFs,
 * and plain-text/code files) without indexing them into the persistent LanceDB RAG store.
 */
@Injectable()
export class AttachmentExtractorService {
  constructor(private readonly documentsService: DocumentsService) {}

  /** Separates attached images, extracts PDF text (with Vision OCR fallback), and decodes text files. */
  async extractFromAttachments(
    attachments?: ChatAttachmentDto[],
  ): Promise<ExtractedAttachmentsResult> {
    const images: string[] = [];
    const textContexts: string[] = [];
    const storedMetadata: StoredAttachmentMeta[] = [];

    if (!Array.isArray(attachments) || attachments.length === 0) {
      return { images, textContexts, storedMetadata };
    }

    for (let i = 0; i < attachments.length; i++) {
      const att = attachments[i];
      if (!att?.base64) continue;

      const mime = (att.mimeType || '').toLowerCase();
      const lowerName = (att.name || '').toLowerCase();

      storedMetadata.push({
        id: `att-${Date.now()}-${i}`,
        name: att.name,
        mimeType: att.mimeType || 'application/octet-stream',
        size: att.size || 0,
        previewUrl: mime.startsWith('image/')
          ? `data:${att.mimeType || 'image/png'};base64,${att.base64}`
          : undefined,
      });

      if (mime.startsWith('image/')) {
        images.push(att.base64);
        try {
          const ocrText = await this.documentsService.extractTextFromImage(att.base64);
          if (ocrText) {
            textContexts.push(`[Attached Image OCR: ${att.name}]\n${ocrText}`);
          }
        } catch {
          // Non-fatal: vision models still receive the raw image in `images`
        }
      } else if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
        try {
          const pdfBuf = Buffer.from(att.base64, 'base64');
          const extracted = await this.documentsService.extractPdfPages(pdfBuf, att.name);
          const combined = extracted.pages
            .map((p) => `[Page ${p.page}]\n${p.text}`)
            .join('\n\n');
          if (combined.trim()) {
            textContexts.push(`[Attached PDF: ${att.name}]\n${combined}`);
          } else {
            textContexts.push(
              `[Attached PDF: ${att.name} - no text could be extracted; if this is a scanned/image-only PDF, verify that a vision model (such as gemma4:e4b) is available in Ollama]`,
            );
          }
        } catch (err: any) {
          textContexts.push(`[Attached PDF: ${att.name} - extraction error: ${err.message}]`);
        }
      } else {
        // Plain text, Markdown, JSON, CSV, source code, logs, etc.
        const textContent = Buffer.from(att.base64, 'base64').toString('utf-8').trim();
        if (textContent) {
          textContexts.push(`[Attached File: ${att.name}]\n${textContent}`);
        }
      }
    }

    return { images, textContexts, storedMetadata };
  }
}
