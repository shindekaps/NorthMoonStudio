import React from "react";
import "./CitationChip.css";

export interface CitationChipProps {
  index: number;
  source: string;
  page?: number | string;
  onClick?: () => void;
}

export const CitationChip: React.FC<CitationChipProps> = ({
  index,
  source,
  page,
  onClick,
}) => {
  return (
    <button
      type="button"
      className="citation-chip"
      onClick={onClick}
      aria-label={`Source ${index}, ${source}${page ? `, page ${page}` : ""}`}
    >
      <span className="citation-num">[{index}]</span>
      <span className="citation-label">{source}{page ? ` p.${page}` : ""}</span>
    </button>
  );
};

export interface HighlightedPassageProps {
  children: React.ReactNode;
  citationIndex?: number;
}

export const HighlightedPassage: React.FC<HighlightedPassageProps> = ({
  children,
}) => {
  return <div className="source-passage">{children}</div>;
};
