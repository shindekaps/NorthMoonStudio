import React, { useState } from "react";
import { Loader2, CheckCircle2, AlertTriangle, ChevronRight } from "lucide-react";
import "./ToolCallCard.css";

export type ToolStatus = "running" | "done" | "failed";

export interface ToolCallCardProps {
  toolName: string;
  status: ToolStatus;
  duration?: string;
  errorMessage?: string;
  args?: Record<string, unknown> | string;
  result?: string;
}

export const ToolCallCard: React.FC<ToolCallCardProps> = ({
  toolName,
  status,
  duration,
  errorMessage,
  args,
  result,
}) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="toolcard" data-status={status}>
      <button
        type="button"
        className="toolcard-header"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
      >
        <div className="toolcard-meta">
          <span className="toolcard-chevron">
            <ChevronRight size={14} className={isOpen ? "open" : ""} />
          </span>
          <span className="toolcard-name">{toolName}</span>
        </div>

        <div className="toolcard-status-info">
          {status === "running" && (
            <div className="status-running">
              <Loader2 size={14} className="spin icon" />
              <span>Running...</span>
            </div>
          )}
          {status === "done" && (
            <div className="status-done">
              <CheckCircle2 size={14} className="icon" />
              <span>{duration || "Complete"}</span>
            </div>
          )}
          {status === "failed" && (
            <div className="status-failed">
              <AlertTriangle size={14} className="icon" />
              <span className="reason">{errorMessage || "Failed"}</span>
            </div>
          )}
        </div>
      </button>

      {isOpen && (
        <div className="toolcard-detail">
          {args && (
            <div className="toolcard-section">
              <div className="toolcard-subheading">Arguments:</div>
              <pre className="toolcard-code">
                {typeof args === "string" ? args : JSON.stringify(args, null, 2)}
              </pre>
            </div>
          )}
          {result && (
            <div className="toolcard-section">
              <div className="toolcard-subheading">Result:</div>
              <pre className="toolcard-code">{result}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
