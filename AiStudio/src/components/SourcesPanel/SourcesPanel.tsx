import React from "react";
import { X, FileText, ExternalLink } from "lucide-react";
import { HighlightedPassage } from "../CitationChip/CitationChip";
import "./SourcesPanel.css";

export interface SourceCitation {
  id: string;
  index: number;
  fileName: string;
  page: number;
  highlightedSnippet: string;
  accuracy?: number;
}

export interface SourcesPanelProps {
  isOpen: boolean;
  onClose: () => void;
  sources?: SourceCitation[];
}

export const SourcesPanel: React.FC<SourcesPanelProps> = ({
  isOpen,
  onClose,
  sources = [],
}) => {
  if (!isOpen) return null;

  return (
    <aside className="sources-panel" aria-label="Referenced Sources">
      <div className="sources-header">
        <div className="sources-title-row">
          <FileText size={18} className="sources-icon" />
          <h2 className="sources-title">Sources</h2>
        </div>
        <button
          type="button"
          className="sources-close-btn"
          onClick={onClose}
          aria-label="Close sources panel"
        >
          <X size={16} />
        </button>
      </div>

      <div className="sources-content">
        {sources.length === 0 ? (
          <div className="sources-empty">
            No knowledge base sources were used in this conversation.
          </div>
        ) : (
          <>
            <div className="sources-count">
              {sources.length} document citation{sources.length === 1 ? "" : "s"} referenced
            </div>

            <div className="sources-list">
              {sources.map((item) => {
                const accuracyTier =
                  typeof item.accuracy === "number"
                    ? item.accuracy >= 75
                      ? "high"
                      : item.accuracy >= 50
                        ? "medium"
                        : "low"
                    : undefined;
                return (
                  <div key={item.id} className="source-card">
                    <div className="source-card-header">
                      <span className="source-card-badge">[{item.index}]</span>
                      <span className="source-card-name">{item.fileName}</span>
                      {typeof item.accuracy === "number" && (
                        <span
                          className={`source-card-accuracy tier-${accuracyTier}`}
                          title="Vector similarity match accuracy"
                        >
                          {item.accuracy}% match
                        </span>
                      )}
                      <span className="source-card-page">p.{item.page}</span>
                    </div>

                    <HighlightedPassage>
                      &ldquo;{item.highlightedSnippet}&rdquo;
                    </HighlightedPassage>

                    <div className="source-card-footer">
                      <button type="button" className="source-open-doc-btn">
                        <span>View page {item.page}</span>
                        <ExternalLink size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
