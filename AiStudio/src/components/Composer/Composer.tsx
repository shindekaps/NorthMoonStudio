import React, { useState, useRef, useEffect } from "react";
import { Paperclip, ArrowUp, Square } from "lucide-react";
import "./Composer.css";

export interface ComposerProps {
  isStreaming?: boolean;
  placeholder?: string;
  onSend?: (text: string) => void;
  onStop?: () => void;
  onAttach?: () => void;
  disabled?: boolean;
}

export const Composer: React.FC<ComposerProps> = ({
  isStreaming = false,
  placeholder = "Ask, attach a PDF or image...",
  onSend,
  onStop,
  onAttach,
  disabled = false,
}) => {
  const [value, setValue] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-grow textarea height as lines are added (e.g. via Shift+Enter)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!isStreaming && value.trim()) {
        onSend?.(value);
        setValue("");
      }
    }
  };

  const handleButtonClick = () => {
    if (isStreaming) {
      onStop?.();
    } else if (value.trim()) {
      onSend?.(value);
      setValue("");
    }
  };

  return (
    <div className="composer-container">
      <div className="composer">
        <button
          type="button"
          className="composer-btn-attach"
          onClick={onAttach}
          aria-label="Attach PDF or image"
          title="Attach PDF or image"
        >
          <Paperclip size={18} />
        </button>

        <textarea
          ref={textareaRef}
          className="composer-textarea"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
          disabled={disabled}
        />

        <button
          type="button"
          className="send"
          data-state={isStreaming ? "stop" : "send"}
          onClick={handleButtonClick}
          disabled={!isStreaming && (!value.trim() || disabled)}
          aria-label={isStreaming ? "Stop generation" : "Send message"}
          title={isStreaming ? "Stop generation (Esc)" : "Send (Enter)"}
        >
          {isStreaming ? <Square size={14} fill="currentColor" /> : <ArrowUp size={18} />}
        </button>
      </div>
      <div className="composer-hint">
        <span><kbd>Enter</kbd> sends &bull; <kbd>Shift + Enter</kbd> adds line &bull; <kbd>/</kbd> focuses</span>
      </div>
    </div>
  );
};
