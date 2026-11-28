import type { ComponentPropsWithoutRef, ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "../CodeBlock/CodeBlock";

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
        img({ src, alt }: ComponentPropsWithoutRef<"img">) {
          if (!src) return null;
          return (
            <span className="msg-generated-image-wrap">
              <img src={src} alt={alt || "Generated image"} className="msg-generated-image" />
              <span className="msg-generated-image-footer">
                {alt && <span className="msg-generated-image-caption">{alt}</span>}
                <a
                  href={src}
                  download={`generated-image-${Date.now()}.png`}
                  className="msg-generated-image-download"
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
