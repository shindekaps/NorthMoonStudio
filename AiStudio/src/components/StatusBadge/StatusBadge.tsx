import React from "react";
import "./StatusBadge.css";

export type StatusBadgeVariant = "success" | "warning" | "error" | "info";

export interface StatusBadgeProps {
  status: StatusBadgeVariant;
  label: string;
  icon?: React.ReactNode;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, label, icon }) => {
  return (
    <span className="badge" data-status={status}>
      {icon && <span className="badge-icon">{icon}</span>}
      {label}
    </span>
  );
};
