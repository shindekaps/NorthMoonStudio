import React, { useState } from "react";
import type { FeedbackLogItem } from "../types";
import { Button } from "../components/button/Button";
import { apiService } from "../services/api";
import { triggerSafeDownload } from "../utils/download";
import { Download, ThumbsUp, ThumbsDown, ShieldAlert, CheckSquare } from "lucide-react";
import "./FeedbackReviewPage.css";

export interface FeedbackReviewPageProps {
  feedbackLogs: FeedbackLogItem[];
  onLogsChange: (logs: FeedbackLogItem[]) => void;
}

export const FeedbackReviewPage: React.FC<FeedbackReviewPageProps> = ({
  feedbackLogs,
  onLogsChange,
}) => {
  const [copiedNotification, setCopiedNotification] = useState(false);

  const handleToggleApproved = async (id: string) => {
    const next = feedbackLogs.map((l) =>
      l.id === id ? { ...l, approvedForTraining: !l.approvedForTraining } : l,
    );
    onLogsChange(next);
    localStorage.setItem("myai_feedback_logs_v1", JSON.stringify(next));
    try {
      await apiService.toggleFeedbackApproved(id);
    } catch {
      // Offline fallback
    }
  };

  const handleToggleSensitive = async (id: string) => {
    const next = feedbackLogs.map((l) =>
      l.id === id ? { ...l, containsSensitive: !l.containsSensitive } : l,
    );
    onLogsChange(next);
    localStorage.setItem("myai_feedback_logs_v1", JSON.stringify(next));
    try {
      await apiService.toggleFeedbackSensitive(id);
    } catch {
      // Offline fallback
    }
  };

  const handleExportJsonl = async () => {
    // Check if backend is available for direct database export
    const isBackend = await apiService.isBackendAvailable();
    if (isBackend) {
      await triggerSafeDownload("/api/feedback/export", "feedback-export.jsonl");
      setCopiedNotification(true);
      setTimeout(() => setCopiedNotification(false), 2000);
      return;
    }

    // Only rows where approved_for_training = true and contains_sensitive = false
    const validRows = feedbackLogs.filter(
      (item) => item.approvedForTraining && !item.containsSensitive,
    );

    if (validRows.length === 0) {
      alert("No approved non-sensitive rows selected for training yet. Check 'Approve for training' on desired items.");
      return;
    }

    const lines = validRows.map((row) => {
      const msgs = [];
      if (row.systemPrompt) {
        msgs.push({ role: "system", content: row.systemPrompt });
      }
      msgs.push({ role: "user", content: row.userPrompt });
      msgs.push({
        role: "assistant",
        content: row.correctedAnswer || row.modelAnswer,
      });

      return JSON.stringify({ messages: msgs });
    });

    const blob = new Blob([lines.join("\n")], { type: "application/jsonl" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "train.jsonl";
    a.click();
    URL.revokeObjectURL(url);

    setCopiedNotification(true);
    setTimeout(() => setCopiedNotification(false), 2000);
  };

  return (
    <div className="feedback-page">
      <div className="feedback-header">
        <div>
          <h1>Curate Training Data (Week 9+)</h1>
          <p className="feedback-subtitle">
            Review your ratings and corrected answers before exporting for LoRA/QLoRA fine-tuning. Only approved rows without sensitive data are included in <code>train.jsonl</code>.
          </p>
        </div>

        <Button
          variant="primary"
          onClick={handleExportJsonl}
          icon={<Download size={16} />}
        >
          {copiedNotification ? "Exported train.jsonl!" : "Export train.jsonl"}
        </Button>
      </div>

      {feedbackLogs.length === 0 ? (
        <div className="feedback-empty">
          <p>No rated answers logged yet.</p>
          <span className="sub-hint">
            In any chat, click <strong>Good</strong>, <strong>Needs work</strong>, or <strong>Edit answer</strong> under an assistant message to record training feedback here.
          </span>
        </div>
      ) : (
        <div className="feedback-table-container">
          <div className="feedback-table">
            <div className="feedback-row head">
              <span className="col-rating">Rating</span>
              <span className="col-model">Model</span>
              <span className="col-prompt">User Prompt</span>
              <span className="col-answers">Model Answer & Correction</span>
              <span className="col-flags">Gates & Controls</span>
            </div>

            {feedbackLogs.map((log) => (
              <div key={log.id} className="feedback-row">
                <div className="col-rating">
                  {log.rating === 1 ? (
                    <span className="badge-good">
                      <ThumbsUp size={14} /> Good
                    </span>
                  ) : (
                    <span className="badge-needs">
                      <ThumbsDown size={14} /> Needs work
                    </span>
                  )}
                </div>

                <div className="col-model">
                  <code>{log.model}</code>
                </div>

                <div className="col-prompt">
                  <div className="prompt-preview">{log.userPrompt}</div>
                </div>

                <div className="col-answers">
                  <div className="answer-block model">
                    <span className="label">Original:</span>
                    <p>{log.modelAnswer.slice(0, 160)}...</p>
                  </div>
                  {log.correctedAnswer && (
                    <div className="answer-block corrected">
                      <span className="label">Corrected:</span>
                      <p>{log.correctedAnswer}</p>
                    </div>
                  )}
                </div>

                <div className="col-flags">
                  <label className="checkbox-control">
                    <input
                      type="checkbox"
                      checked={log.approvedForTraining}
                      onChange={() => handleToggleApproved(log.id)}
                    />
                    <CheckSquare size={14} className="icon-approve" />
                    <span>Approve for training</span>
                  </label>

                  <label className="checkbox-control sensitive">
                    <input
                      type="checkbox"
                      checked={log.containsSensitive}
                      onChange={() => handleToggleSensitive(log.id)}
                    />
                    <ShieldAlert size={14} className="icon-sensitive" />
                    <span>Contains sensitive data</span>
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
