import React, { useState } from "react";
import { Copy, Check, Edit2, FileText } from "lucide-react";
import type { ChatAttachment } from "../../types";
import "./UserMessage.css";

export interface UserMessageProps {
  content: string;
  attachments?: ChatAttachment[];
  onEdit?: () => void;
}

export const UserMessage: React.FC<UserMessageProps> = ({ content, attachments, onEdit }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="msg msg-user-wrapper">
      <div className="msg-user">
        {attachments && attachments.length > 0 && (
          <div className="msg-user-attachments">
            {attachments.map((att) =>
              att.previewUrl ? (
                <img key={att.id} src={att.previewUrl} alt={att.name} className="msg-user-att-img" />
              ) : (
                <span key={att.id} className="msg-user-att-file">
                  <FileText size={13} />
                  <span>{att.name}</span>
                </span>
              ),
            )}
          </div>
        )}
        <div className="msg-user-content">{content}</div>
        <div className="msg-user-actions">
          {onEdit && (
            <button
              type="button"
              className="msg-quiet-btn"
              onClick={onEdit}
              title="Edit message"
              aria-label="Edit message"
            >
              <Edit2 size={14} />
            </button>
          )}
          <button
            type="button"
            className="msg-quiet-btn"
            onClick={handleCopy}
            title={copied ? "Copied" : "Copy text"}
            aria-label="Copy message"
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </div>
      </div>
    </div>
  );
};
