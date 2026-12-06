import type { ComponentPropsWithoutRef, ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "../CodeBlock/CodeBlock";
import {
  filenameFromUrl,
  isLocalDownloadUrl,
  triggerSafeDownload,
} from "../../utils/download";

/**
 * Props for rendering formatted assistant markdown content.
 */
export interface MarkdownContentProps {
  content: string;
}

/**
 * Allows standard URLs plus `data:image/*` URLs for generated images.
 */
function transformMarkdownUrl(url: string): string {
  if (url.startsWith("data:image/")) {
    return url;
  }
  return defaultUrlTransform(url);
}

/**
 * Renders GitHub-flavored Markdown with syntax-highlighted `CodeBlock`
 * components for fenced or multi-line code blocks, and styled image frames.
 */
export function MarkdownContent({ content }: MarkdownContentProps) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      urlTransform={transformMarkdownUrl}
      components={{
        code({ className, children, ...props }: ComponentPropsWithoutRef<"code">) {
          const match = /language-(\w+)/.exec(className || "");
          const isMultiLine = String(children).includes("\n");
          const isBlock = Boolean(match || isMultiLine);
          if (isBlock) {
            return (
              <CodeBlock
                language={match ? match[1] : "text"}
                code={String(children).replace(/\n$/, "")}
              />
            );
          }
          return (
            <code className={className} {...props}>
              {children}
            </code>
          );
        },
        pre({ children }: { children?: ReactNode }) {
          return <>{children}</>;
        },
        a({ href, children, onClick, ...props }: ComponentPropsWithoutRef<"a">) {
          const isHashOnly = Boolean(href && href.startsWith("#"));
          if (isHashOnly) {
            return (
              <a href={href} onClick={onClick} {...props}>
                {children}
              </a>
            );
          }
          const isLocalDownload = isLocalDownloadUrl(href);
          return (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                onClick?.(event);
                if (event.defaultPrevented) return;
                if (isLocalDownload && href) {
                  event.preventDefault();
                  void triggerSafeDownload(href);
                }
              }}
              {...props}
            >
              {children}
            </a>
          );
        },
        img({ src, alt }: ComponentPropsWithoutRef<"img">) {
          if (!src) return null;
          const downloadName = filenameFromUrl(src, "generated-image.png");
          return (
            <span className="msg-generated-image-wrap">
              <img src={src} alt={alt || "Generated image"} className="msg-generated-image" />
              <span className="msg-generated-image-footer">
                {alt && <span className="msg-generated-image-caption">{alt}</span>}
                <a
                  href={src}
                  download={downloadName}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="msg-generated-image-download"
                  onClick={(event) => {
                    event.preventDefault();
                    void triggerSafeDownload(src, downloadName);
                  }}
                >
                  Download
                </a>
              </span>
            </span>
          );
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
}
