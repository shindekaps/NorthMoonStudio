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
}

export interface SourcesPanelProps {
  isOpen: boolean;
  onClose: () => void;
  sources?: SourceCitation[];
}

const DEFAULT_SOURCES: SourceCitation[] = [
  {
    id: "s1",
    index: 1,
    fileName: "Report.pdf",
    page: 4,
    highlightedSnippet:
      "Duplicate keys on both sides multiply the result rows. Always verify with df.duplicated(subset=key).sum() before merging large tables.",
  },
  {
    id: "s2",
    index: 2,
    fileName: "Report.pdf",
    page: 7,
    highlightedSnippet:
      "Merge validation rule: validate='one_to_one' ensures both keys are strictly unique across matching frames.",
  },
];

export const SourcesPanel: React.FC<SourcesPanelProps> = ({
  isOpen,
  onClose,
  sources = DEFAULT_SOURCES,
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
        <div className="sources-count">
          {sources.length} document citation{sources.length === 1 ? "" : "s"} referenced
        </div>

        <div className="sources-list">
          {sources.map((item) => (
            <div key={item.id} className="source-card">
              <div className="source-card-header">
                <span className="source-card-badge">[{item.index}]</span>
                <span className="source-card-name">{item.fileName}</span>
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
          ))}
        </div>
      </div>
    </aside>
  );
};
