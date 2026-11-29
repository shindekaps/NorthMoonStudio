import React, { useState } from "react";
import { Copy, Check, RotateCw, ThumbsUp, ThumbsDown, Edit3, FileDown } from "lucide-react";
import { apiService } from "../../services/api";
import "./AssistantMessage.css";

export interface AssistantMessageProps {
  modelName?: string;
  rawContent?: string;
  isStreaming?: boolean;
  isLatest?: boolean;
  children: React.ReactNode;
  onRegenerate?: () => void;
  onEdit?: () => void;
  onFeedback?: (type: "good" | "needs_work") => void;
}

export const AssistantMessage: React.FC<AssistantMessageProps> = ({
  modelName = "Assistant",
  rawContent,
  isStreaming = false,
  isLatest = false,
  children,
  onRegenerate,
  onEdit,
  onFeedback,
}) => {
  const [copied, setCopied] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [feedback, setFeedback] = useState<"good" | "needs_work" | null>(null);

  const handleCopy = () => {
    const textToCopy = rawContent ?? (typeof children === "string" ? children : "");
    navigator.clipboard?.writeText(textToCopy);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleExportPdf = async () => {
    const content = rawContent?.trim();
    if (!content || isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const result = await apiService.generatePdf({
        title: "NorthMoon Studio Export",
        content,
      });
      const link = document.createElement("a");
      link.href = result.pdfUrl;
      link.download = result.filename;
      link.target = "_blank";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch {
      // Non-fatal
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleFeedback = (type: "good" | "needs_work") => {
    const next = feedback === type ? null : type;
    setFeedback(next);
    if (next) onFeedback?.(next);
  };

  return (
    <div className={`msg msg-assistant-wrapper ${isLatest ? "latest" : ""}`}>
      <div className="msg-assistant-name">{modelName}</div>

      <div className="msg-assistant">
        {children}
        {isStreaming && <span className="caret" aria-hidden="true" />}
      </div>

      <div className="msg-toolbar">
        <button
          type="button"
          className="toolbar-btn"
          onClick={handleCopy}
          aria-label={copied ? "Copied" : "Copy answer"}
          title={copied ? "Copied" : "Copy"}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>

        {rawContent && !isStreaming && (
          <button
            type="button"
            className="toolbar-btn"
            onClick={handleExportPdf}
            disabled={isExportingPdf}
            aria-label="Save as PDF"
            title="Compile and download as PDF"
          >
            <FileDown size={14} />
            <span>{isExportingPdf ? "Exporting..." : "Save PDF"}</span>
          </button>
        )}

        {onRegenerate && (
          <button
            type="button"
            className="toolbar-btn"
            onClick={onRegenerate}
            aria-label="Regenerate response"
            title="Regenerate"
          >
            <RotateCw size={14} />
            <span>Regenerate</span>
          </button>
        )}

        <button
          type="button"
          className={`toolbar-btn feedback-good ${feedback === "good" ? "selected" : ""}`}
          aria-pressed={feedback === "good"}
          onClick={() => handleFeedback("good")}
          aria-label="Good answer"
          title="Good answer"
        >
          <ThumbsUp size={14} />
          <span>Good</span>
        </button>

        <button
          type="button"
          className={`toolbar-btn feedback-needs ${feedback === "needs_work" ? "selected" : ""}`}
          aria-pressed={feedback === "needs_work"}
          onClick={() => handleFeedback("needs_work")}
          aria-label="Needs work"
          title="Needs work"
        >
          <ThumbsDown size={14} />
          <span>Needs work</span>
        </button>

        {onEdit && (
          <button
            type="button"
            className="toolbar-btn"
            onClick={onEdit}
            aria-label="Edit answer"
            title="Edit answer"
          >
            <Edit3 size={14} />
            <span>Edit answer</span>
          </button>
        )}
      </div>
    </div>
  );
};
