import { AssistantMessage } from "../AssistantMessage/AssistantMessage";
import { EmptyChatState } from "../EmptyChatState/EmptyChatState";
import { MarkdownContent } from "../MarkdownContent/MarkdownContent";
import { ToolCallCard } from "../ToolCallCard/ToolCallCard";
import { UserMessage } from "../UserMessage/UserMessage";
import type { Message } from "../../types";

/**
 * Props for the conversation message feed.
 */
export interface ChatMessageListProps {
  messages: Message[];
  modelName: string;
  isStreaming: boolean;
  onSelectStarterPrompt: (prompt: string) => void;
  onRegenerate: () => void;
  onFeedback: (messageId: string, ratingType: "good" | "needs_work") => void;
}

/**
 * Renders either the empty welcome state or the ordered list of user and
 * assistant messages (with tool call cards and streaming indicators).
 */
export function ChatMessageList({
  messages,
  modelName,
  isStreaming,
  onSelectStarterPrompt,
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
          return (
            <UserMessage
              key={message.id}
              content={message.content}
              attachments={message.attachments}
              onEdit={() => {
                // Reserved for inline message edit-and-resend workflow
              }}
            />
          );
        }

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
                <span className="generating-hint">{message.statusText || "Thinking..."}</span>
              ) : null}
            </div>
          </AssistantMessage>
        );
      })}
    </>
  );
}
