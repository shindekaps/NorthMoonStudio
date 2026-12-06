import React, { useState, useRef, useEffect } from "react";
import {
  Paperclip,
  ArrowUp,
  Square,
  X,
  FileText,
  Image as ImageIcon,
  FileCode,
  Sparkles,
  Database,
  Check,
} from "lucide-react";
import type { ChatAttachment, DocumentItem } from "../../types";
import "./Composer.css";

export interface ComposerProps {
  isStreaming?: boolean;
  placeholder?: string;
  documents?: DocumentItem[];
  onSend?: (
    text: string,
    attachments?: ChatAttachment[],
    options?: { imageGeneration?: boolean; selectedDocumentIds?: string[] },
  ) => void;
  onStop?: () => void;
  disabled?: boolean;
}

const ALL_ACCEPTED_FILES =
  "image/*,.pdf,.txt,.md,.csv,.json,.ts,.tsx,.js,.jsx,.py,.html,.css,.xml,.yaml,.yml,.sql,.sh,.log";
const CODE_TEXT_ACCEPT =
  ".txt,.md,.csv,.json,.ts,.tsx,.js,.jsx,.py,.html,.css,.xml,.yaml,.yml,.sql,.sh,.log";
const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

function readFileAsAttachment(file: File): Promise<ChatAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const commaIdx = dataUrl.indexOf(",");
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      const isImage = file.type.startsWith("image/");
      resolve({
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        size: file.size,
        base64,
        previewUrl: isImage ? dataUrl : undefined,
      });
    };
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export const Composer: React.FC<ComposerProps> = ({
  isStreaming = false,
  placeholder = "Ask, attach a PDF, image, or code file...",
  documents = [],
  onSend,
  onStop,
  disabled = false,
}) => {
  const [value, setValue] = useState("");
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isAttachMenuOpen, setIsAttachMenuOpen] = useState(false);
  const [imageMode, setImageMode] = useState(false);
  const [fileAccept, setFileAccept] = useState(ALL_ACCEPTED_FILES);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);

  // Close attachment popover on outside click or Escape
  useEffect(() => {
    if (!isAttachMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setIsAttachMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsAttachMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [isAttachMenuOpen]);

  const openFilePickerWithAccept = (accept: string) => {
    setIsAttachMenuOpen(false);
    setFileAccept(accept);
    // Defer click until React updates the input's accept attribute
    setTimeout(() => fileInputRef.current?.click(), 0);
  };

  // Auto-grow textarea height as lines are added (e.g. via Shift+Enter)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);

  const handleFilesAdded = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const fileArr = Array.from(files);
    const oversized = fileArr.filter((f) => f.size > MAX_ATTACHMENT_SIZE_BYTES);
    const valid = fileArr.filter((f) => f.size <= MAX_ATTACHMENT_SIZE_BYTES);

    if (oversized.length > 0) {
      const names = oversized.map((f) => f.name).join(", ");
      setAttachmentError(`File size must not exceed 10 MB (${names}).`);
    } else {
      setAttachmentError(null);
    }

    if (valid.length === 0) return;
    const parsed = await Promise.all(valid.map(readFileAsAttachment));
    setAttachments((prev) => [...prev, ...parsed]);
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const toggleSelectedDoc = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    );
  };

  const indexedDocs = documents.filter((d) => d.status === "indexed");
  const selectedDocs = indexedDocs.filter((d) => selectedDocIds.includes(d.id));

  const triggerSend = () => {
    const hasText = Boolean(value.trim());
    const hasAtts = attachments.length > 0;
    const hasSelectedDocs = selectedDocs.length > 0;
    if (!hasText && !hasAtts && !hasSelectedDocs) return;

    const textToSend = hasText
      ? value
      : hasSelectedDocs && !hasAtts
        ? `Answer using the selected knowledge base document(s): ${selectedDocs.map((d) => d.name).join(", ")}.`
        : "Please analyze the attached file(s).";
    onSend?.(textToSend, hasAtts ? attachments : undefined, {
      imageGeneration: imageMode,
      ...(hasSelectedDocs ? { selectedDocumentIds: selectedDocs.map((d) => d.id) } : {}),
    });
    setValue("");
    setAttachments([]);
    setSelectedDocIds([]);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!isStreaming) {
        triggerSend();
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      handleFilesAdded(pastedFiles);
    }
  };

  const handleButtonClick = () => {
    if (isStreaming) {
      onStop?.();
    } else {
      triggerSend();
    }
  };

  const canSend = Boolean(value.trim() || attachments.length > 0 || selectedDocs.length > 0);

  return (
    <div
      className="composer-container"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        handleFilesAdded(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={fileAccept}
        className="composer-file-input"
        onChange={(e) => {
          handleFilesAdded(e.target.files);
          e.target.value = "";
        }}
      />

      <div className="composer-box">
        {attachmentError && (
          <div className="composer-att-error" role="alert">
            <span>{attachmentError}</span>
            <button
              type="button"
              className="composer-att-remove"
              onClick={() => setAttachmentError(null)}
              aria-label="Dismiss file size error"
            >
              <X size={12} />
            </button>
          </div>
        )}
        {(attachments.length > 0 || selectedDocs.length > 0) && (
          <div className="composer-attachments-bar">
            {attachments.map((att) => (
              <div key={att.id} className="composer-att-chip">
                {att.previewUrl ? (
                  <img src={att.previewUrl} alt={att.name} className="composer-att-thumb" />
                ) : (
                  <FileText size={14} className="composer-att-icon" />
                )}
                <span className="composer-att-name" title={att.name}>
                  {att.name}
                </span>
                <button
                  type="button"
                  className="composer-att-remove"
                  onClick={() => handleRemoveAttachment(att.id)}
                  aria-label={`Remove ${att.name}`}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            {selectedDocs.map((doc) => (
              <div
                key={doc.id}
                className="composer-att-chip kb"
                title={`Using saved KB file (${doc.pages} pages)`}
              >
                <Database size={13} className="composer-att-icon" />
                <span className="composer-att-name">{doc.name}</span>
                <button
                  type="button"
                  className="composer-att-remove"
                  onClick={() => toggleSelectedDoc(doc.id)}
                  aria-label={`Remove ${doc.name}`}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="composer-input-row">
          <div className="composer-attach-wrapper" ref={attachMenuRef}>
            {isAttachMenuOpen && (
              <div className="composer-attach-menu" role="menu" aria-label="Attach files">
                <button
                  type="button"
                  role="menuitem"
                  className="composer-attach-menu-item"
                  onClick={() => openFilePickerWithAccept("image/*")}
                >
                  <ImageIcon size={15} className="menu-item-icon" />
                  <span>Upload Image</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="composer-attach-menu-item"
                  onClick={() => openFilePickerWithAccept(".pdf")}
                >
                  <FileText size={15} className="menu-item-icon" />
                  <span>Upload PDF</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="composer-attach-menu-item"
                  onClick={() => openFilePickerWithAccept(CODE_TEXT_ACCEPT)}
                >
                  <FileCode size={15} className="menu-item-icon" />
                  <span>Code / Text / CSV</span>
                </button>
                {indexedDocs.length > 0 && (
                  <>
                    <div className="composer-attach-menu-divider" />
                    <div className="composer-attach-menu-section">
                      <Database size={12} />
                      <span>From Knowledge Base</span>
                    </div>
                    <div className="composer-attach-kb-list">
                      {indexedDocs.map((doc) => {
                        const isPicked = selectedDocIds.includes(doc.id);
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={isPicked}
                            className={`composer-attach-menu-item kb ${isPicked ? "selected" : ""}`}
                            onClick={() => {
                              toggleSelectedDoc(doc.id);
                              setIsAttachMenuOpen(false);
                            }}
                            title={`Use ${doc.name} (${doc.pages} pages)`}
                          >
                            {isPicked ? (
                              <Check size={14} className="menu-item-icon" />
                            ) : (
                              <FileText size={14} className="menu-item-icon" />
                            )}
                            <span className="kb-doc-name">{doc.name}</span>
                            <span className="kb-doc-meta">{doc.pages}p</span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            <button
              type="button"
              className={`composer-btn-attach ${isAttachMenuOpen ? "active" : ""}`}
              onClick={() => setIsAttachMenuOpen((prev) => !prev)}
              aria-expanded={isAttachMenuOpen}
              aria-haspopup="menu"
              aria-label="Attach files"
              title="Attach image, PDF, or code file"
            >
              <Paperclip size={18} />
            </button>
          </div>

          <button
            type="button"
            className={`composer-btn-attach ${imageMode ? "active" : ""}`}
            onClick={() => setImageMode((prev) => !prev)}
            aria-pressed={imageMode}
            aria-label="Toggle image generation mode"
            title={imageMode ? "Image generation ON (FLUX.1 schnell)" : "Enable image generation mode"}
          >
            <Sparkles size={17} />
          </button>

          <textarea
            ref={textareaRef}
            className="composer-textarea"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              imageMode
                ? "Describe the image to generate with FLUX.1 schnell..."
                : placeholder
            }
            rows={1}
            disabled={disabled}
          />

          <button
            type="button"
            className="send"
            data-state={isStreaming ? "stop" : "send"}
            onClick={handleButtonClick}
            disabled={!isStreaming && (!canSend || disabled)}
            aria-label={isStreaming ? "Stop generation" : "Send message"}
            title={isStreaming ? "Stop generation (Esc)" : "Send (Enter)"}
          >
            {isStreaming ? <Square size={14} fill="currentColor" /> : <ArrowUp size={18} />}
          </button>
        </div>
      </div>

      <div className="composer-hint">
        <span>
          <kbd>Enter</kbd> sends &bull; <kbd>Shift + Enter</kbd> adds line &bull; Attach or paste files (max 10 MB)
        </span>
      </div>
    </div>
  );
};
