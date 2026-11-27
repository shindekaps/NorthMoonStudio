import type { ComponentPropsWithoutRef, ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "../CodeBlock/CodeBlock";

/**
 * Props for rendering formatted assistant markdown content.
 */
export interface MarkdownContentProps {
  content: string;
}

/**
 * Renders GitHub-flavored Markdown with syntax-highlighted `CodeBlock`
 * components for fenced or multi-line code blocks.
 */
export function MarkdownContent({ content }: MarkdownContentProps) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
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
      }}
    >
      {content}
    </ReactMarkdown>
  );
}
