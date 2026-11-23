import React from "react";
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from "lucide-react";
import "./Toast.css";

export type ToastStatus = "success" | "warning" | "error" | "info";

export interface ToastProps {
  id?: string;
  status?: ToastStatus;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
}

export const Toast: React.FC<ToastProps> = ({
  status = "info",
  message,
  actionLabel,
  onAction,
  onDismiss,
}) => {
  const getIcon = () => {
    switch (status) {
      case "success":
        return <CheckCircle2 size={16} className="toast-icon-success" />;
      case "warning":
        return <AlertTriangle size={16} className="toast-icon-warning" />;
      case "error":
        return <XCircle size={16} className="toast-icon-error" />;
      default:
        return <Info size={16} className="toast-icon-info" />;
    }
  };

  return (
    <div className="toast" data-status={status} role="status">
      <div className="toast-content">
        <span className="toast-symbol">{getIcon()}</span>
        <span className="toast-message">{message}</span>
      </div>

      <div className="toast-actions">
        {actionLabel && (
          <button type="button" className="toast-action-btn" onClick={onAction}>
            {actionLabel}
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            className="toast-close-btn"
            onClick={onDismiss}
            aria-label="Dismiss toast"
          >
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  );
};
