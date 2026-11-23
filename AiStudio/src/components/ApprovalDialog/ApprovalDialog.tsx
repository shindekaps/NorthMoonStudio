import React, { useEffect, useRef } from "react";
import { Button } from "../button/Button";
import "./ApprovalDialog.css";

export interface ApprovalDialogProps {
  isOpen: boolean;
  toolName: string;
  description: string;
  details?: Record<string, string | number>;
  onDeny: () => void;
  onAllowOnce: () => void;
}

export const ApprovalDialog: React.FC<ApprovalDialogProps> = ({
  isOpen,
  toolName,
  description,
  details,
  onDeny,
  onAllowOnce,
}) => {
  const denyButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (isOpen) {
      denyButtonRef.current?.focus();
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onDeny();
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => window.removeEventListener("keydown", handleKeyDown);
    }
  }, [isOpen, onDeny]);

  if (!isOpen) return null;

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <div className="dialog">
        <h2 id="dialog-title">Run tool: {toolName}</h2>
        <p className="dialog-desc">{description}</p>

        {details && (
          <div className="dialog-detail-box">
            {Object.entries(details).map(([k, v]) => (
              <div key={k} className="dialog-detail-row">
                <span className="key">{k}:</span> <span className="val">{v}</span>
              </div>
            ))}
          </div>
        )}

        <div className="dialog-actions">
          <Button
            ref={denyButtonRef}
            variant="secondary"
            onClick={onDeny}
          >
            Deny
          </Button>
          <Button
            variant="primary"
            onClick={onAllowOnce}
          >
            Allow once
          </Button>
        </div>
      </div>
    </div>
  );
};
