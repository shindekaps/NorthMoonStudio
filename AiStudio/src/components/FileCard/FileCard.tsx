import React from "react";
import {
  FileCode2,
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Presentation,
  Loader2,
  ExternalLink,
} from "lucide-react";
import type { GeneratedAttachment } from "../../types";
import "./FileCard.css";

export interface FileCardProps {
  attachment: GeneratedAttachment;
  isActive?: boolean;
  onOpen: (attachment: GeneratedAttachment) => void;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function KindIcon({ kind }: { kind: GeneratedAttachment["kind"] }) {
  switch (kind) {
    case "html":
      return <FileCode2 size={18} />;
    case "pptx":
      return <Presentation size={18} />;
    case "docx":
      return <FileSpreadsheet size={18} />;
    case "image":
      return <ImageIcon size={18} />;
    default:
      return <FileText size={18} />;
  }
}

/**
 * Clickable attachment card rendered inside assistant messages for HTML prototypes
 * and compiled PDF/DOCX/PPTX documents (shows live progress while generating).
 */
export const FileCard: React.FC<FileCardProps> = ({
  attachment,
  isActive = false,
  onOpen,
}) => {
  const isGenerating = attachment.status === "generating";
  const isFailed = attachment.status === "failed";
  const pct =
    attachment.progress && attachment.progress.total > 0
      ? Math.round((attachment.progress.done / attachment.progress.total) * 100)
      : 0;

  return (
    <button
      type="button"
      className={`file-card ${isActive ? "active" : ""} ${isGenerating ? "generating" : ""}`}
      disabled={isGenerating || isFailed}
      onClick={() => onOpen(attachment)}
      aria-label={`Open ${attachment.name}`}
    >
      <div className="file-card-icon">
        {isGenerating ? <Loader2 size={18} className="spin" /> : <KindIcon kind={attachment.kind} />}
      </div>

      <div className="file-card-meta">
        <div className="file-card-title-row">
          <span className="file-card-name">{attachment.name}</span>
          {typeof attachment.version === "number" && attachment.version >= 1 && (
            <span className="file-card-version" title={attachment.changeSummary || undefined}>
              v{attachment.version}
            </span>
          )}
          <span className="file-card-kind">{attachment.kind.toUpperCase()}</span>
        </div>

        {isGenerating ? (
          <div className="file-card-progress-wrap">
            <span className="file-card-sub">
              {attachment.progress
                ? `${attachment.kind === "html" ? "Screen" : "Section"} ${attachment.progress.done} of ${attachment.progress.total}`
                : "Generating..."}
            </span>
            <div className="file-card-progress-track">
              <div className="file-card-progress-bar" style={{ width: `${Math.max(8, pct)}%` }} />
            </div>
          </div>
        ) : (
          <div className="file-card-sub">
            {isFailed
              ? "Generation failed"
              : [
                  formatSize(attachment.size),
                  attachment.changeSummary || "Click to preview",
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </div>
        )}
      </div>

      {!isGenerating && !isFailed && (
        <span className="file-card-action">
          <ExternalLink size={14} />
        </span>
      )}
    </button>
  );
};
