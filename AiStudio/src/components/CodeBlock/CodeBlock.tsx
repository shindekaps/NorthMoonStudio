import React, { useState } from "react";
import { Copy, Check, ChevronDown, ChevronUp } from "lucide-react";
import "./CodeBlock.css";

export interface CodeBlockProps {
  language?: string;
  code: string;
  maxLinesBeforeCollapse?: number;
}

export const CodeBlock: React.FC<CodeBlockProps> = ({
  language = "python",
  code = "",
  maxLinesBeforeCollapse = 30,
}) => {
  const [copied, setCopied] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  const cleanLang = (language || "code").replace(/^language-/, "").toLowerCase();
  const rawCode = typeof code === "string" ? code : String(code || "");
  const lines = rawCode.trim().split("\n");
  const isLong = lines.length > maxLinesBeforeCollapse;
  const displayedCode =
    isLong && !isExpanded ? lines.slice(0, maxLinesBeforeCollapse).join("\n") : rawCode;

  const handleCopy = () => {
    navigator.clipboard?.writeText(rawCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="codeblock">
      <div className="codeblock-head">
        <span className="codeblock-lang">{cleanLang}</span>
        <button
          type="button"
          className="codeblock-copy-btn"
          onClick={handleCopy}
          aria-label={copied ? "Copied" : "Copy code"}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>

      <pre className="codeblock-pre">
        <code>{displayedCode}</code>
      </pre>

      {isLong && (
        <button
          type="button"
          className="codeblock-collapse-btn"
          onClick={() => setIsExpanded(!isExpanded)}
        >
          {isExpanded ? (
            <>
              <ChevronUp size={14} /> Show less
            </>
          ) : (
            <>
              <ChevronDown size={14} /> Show all ({lines.length} lines)
            </>
          )}
        </button>
      )}
    </div>
  );
};
