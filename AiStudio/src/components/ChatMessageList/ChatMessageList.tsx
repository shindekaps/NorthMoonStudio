import { AssistantMessage } from "../AssistantMessage/AssistantMessage";
import { EmptyChatState } from "../EmptyChatState/EmptyChatState";
import { FileCard } from "../FileCard/FileCard";
import { MarkdownContent } from "../MarkdownContent/MarkdownContent";
import { ToolCallCard } from "../ToolCallCard/ToolCallCard";
import { useEffect, useState } from "react";
import { UserMessage } from "../UserMessage/UserMessage";
import {
  isGeneratedAttachment,
  type ChatAttachment,
  type GeneratedAttachment,
  type Message,
} from "../../types";

/**
 * Props for the conversation message feed.
 */
export interface ChatMessageListProps {
  messages: Message[];
  modelName: string;
  isStreaming: boolean;
  activeArtifactId?: string;
  onSelectStarterPrompt: (prompt: string) => void;
  onOpenArtifact?: (attachment: GeneratedAttachment) => void;
  onRegenerate: () => void;
  onFeedback: (messageId: string, ratingType: "good" | "needs_work") => void;
}

/**
 * Renders either the empty welcome state or the ordered list of user and
 * assistant messages (with tool call cards and streaming indicators).
 */
function LiveStatusHint({ text }: { text: string }) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [text]);

  return (
    <span className="generating-hint">
      {text} {elapsedSec > 0 ? `${elapsedSec}s` : ""}
    </span>
  );
}

export function ChatMessageList({
  messages,
  modelName,
  isStreaming,
  activeArtifactId,
  onSelectStarterPrompt,
  onOpenArtifact,
  onRegenerate,
  onFeedback,
}: ChatMessageListProps) {
  if (messages.length === 0) {
    return <EmptyChatState onSelectPrompt={onSelectStarterPrompt} />;
  }

  return (
    <>
      {messages.map((message, idx) => {
        const isLatest = idx === messages.length - 1;

        if (message.role === "user") {
          const userAtts = message.attachments?.filter(
            (a): a is ChatAttachment => !isGeneratedAttachment(a),
          );
          return (
            <UserMessage
              key={message.id}
              content={message.content}
              attachments={userAtts}
              onEdit={() => {
                // Reserved for inline message edit-and-resend workflow
              }}
            />
          );
        }

        const generatedAtts = message.attachments?.filter(isGeneratedAttachment) ?? [];

        return (
          <AssistantMessage
            key={message.id}
            modelName={modelName}
            rawContent={message.content}
            isStreaming={isStreaming && isLatest}
            isLatest={isLatest}
            onRegenerate={isLatest ? onRegenerate : undefined}
            onFeedback={(type) => onFeedback(message.id, type)}
          >
            {message.toolCalls && message.toolCalls.length > 0 && (
              <div className="msg-tools-list">
                {message.toolCalls.map((tool) => (
                  <ToolCallCard
                    key={tool.id}
                    toolName={tool.toolName}
                    status={tool.status}
                    duration={tool.duration}
                    errorMessage={tool.errorMessage}
                    args={tool.args}
                    result={tool.result}
                  />
                ))}
              </div>
            )}

            <div className="msg-text-formatted">
              {message.content ? (
                <MarkdownContent content={message.content} />
              ) : isStreaming ? (
                <LiveStatusHint text={message.statusText || "Thinking..."} />
              ) : null}
            </div>

            {generatedAtts.length > 0 && (
              <div className="msg-files-list">
                {generatedAtts.map((att) => (
                  <FileCard
                    key={att.id}
                    attachment={att}
                    isActive={activeArtifactId === att.id}
                    onOpen={(a) => onOpenArtifact?.(a)}
                  />
                ))}
              </div>
            )}
          </AssistantMessage>
        );
      })}
    </>
  );
}
