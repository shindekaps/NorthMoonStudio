import type { RefObject } from "react";
import { ArrowDown } from "lucide-react";
import { ChatMessageList } from "../ChatMessageList/ChatMessageList";
import { Composer } from "../Composer/Composer";
import { Sidebar } from "../Sidebar/Sidebar";
import { SidePanel } from "../SidePanel/SidePanel";
import { SourcesPanel } from "../SourcesPanel/SourcesPanel";
import type {
  ChatAttachment,
  Conversation,
  DocumentItem,
  GeneratedAttachment,
  SourceItem,
} from "../../types";

/**
 * Props for the main 3-pane chat workbench layout.
 */
export interface ChatWorkbenchProps {
  conversations: Conversation[];
  activeConversation: Conversation;
  activeConversationId: string;
  documents?: DocumentItem[];
  activeSources: SourceItem[];
  isStreaming: boolean;
  ragEnabled: boolean;
  isSourcesOpen: boolean;
  activeArtifact: GeneratedAttachment | null;
  isMobileMenuOpen: boolean;
  showScrollBottom: boolean;
  scrollAreaRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  onScrollToBottom: () => void;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onRenameSession?: (id: string, newTitle: string) => void;
  onDeleteSession?: (id: string) => void;
  onOpenMemory: () => void;
  onOpenSettings: () => void;
  onCloseMobileMenu: () => void;
  onCloseSources: () => void;
  onOpenArtifact: (attachment: GeneratedAttachment) => void;
  onCloseArtifact: () => void;
  onArtifactChange?: (attachment: GeneratedAttachment) => void;
  onSendMessage: (
    text: string,
    attachments?: ChatAttachment[],
    options?: { imageGeneration?: boolean; selectedDocumentIds?: string[] },
  ) => void;
  onStopStreaming: () => void;
  onRegenerate: () => void;
  onFeedback: (messageId: string, ratingType: "good" | "needs_work") => void;
}

/**
 * Quiet workbench layout combining the session Sidebar, scrollable message
 * feed, sticky prompt Composer, and collapsible RAG SourcesPanel.
 */
export function ChatWorkbench({
  conversations,
  activeConversation,
  activeConversationId,
  documents = [],
  activeSources,
  isStreaming,
  ragEnabled,
  isSourcesOpen,
  activeArtifact,
  isMobileMenuOpen,
  showScrollBottom,
  scrollAreaRef,
  onScroll,
  onScrollToBottom,
  onSelectSession,
  onNewChat,
  onRenameSession,
  onDeleteSession,
  onOpenMemory,
  onOpenSettings,
  onCloseMobileMenu,
  onCloseSources,
  onOpenArtifact,
  onCloseArtifact,
  onArtifactChange,
  onSendMessage,
  onStopStreaming,
  onRegenerate,
  onFeedback,
}: ChatWorkbenchProps) {
  return (
    <div className="workbench-layout">
      <Sidebar
        sessions={conversations.map((c) => ({
          id: c.id,
          title: c.title,
          category: c.category,
        }))}
        activeSessionId={activeConversationId}
        onSelectSession={onSelectSession}
        onNewChat={onNewChat}
        onRenameSession={onRenameSession}
        onDeleteSession={onDeleteSession}
        onOpenMemory={onOpenMemory}
        onOpenSettings={onOpenSettings}
        isOpenMobile={isMobileMenuOpen}
        onCloseMobile={onCloseMobileMenu}
      />

      <main className="conversation-column">
        <div
          className="messages-scroll-area"
          ref={scrollAreaRef}
          onScroll={onScroll}
        >
          <div className="conversation-content">
            <ChatMessageList
              messages={activeConversation.messages}
              modelName={activeConversation.model}
              isStreaming={isStreaming}
              activeArtifactId={activeArtifact?.id}
              onSelectStarterPrompt={(prompt) => onSendMessage(prompt)}
              onOpenArtifact={onOpenArtifact}
              onRegenerate={onRegenerate}
              onFeedback={onFeedback}
            />
          </div>
        </div>

        {showScrollBottom && (
          <button
            type="button"
            className="btn-jump-latest"
            onClick={onScrollToBottom}
            aria-label="Jump to latest message"
          >
            <ArrowDown size={14} />
            <span>Jump to latest</span>
          </button>
        )}

        <div className="composer-sticky-bottom">
          <div className="composer-measure-wrap">
            <Composer
              isStreaming={isStreaming}
              documents={documents}
              placeholder={
                ragEnabled
                  ? "Ask anything (grounded in your knowledge base)..."
                  : "Ask anything (pure model mode — RAG off)..."
              }
              onSend={onSendMessage}
              onStop={onStopStreaming}
            />
          </div>
        </div>
      </main>

      {activeArtifact ? (
        <SidePanel
          key={activeArtifact.id}
          attachment={activeArtifact}
          onClose={onCloseArtifact}
          onVersionRestored={onArtifactChange}
        />
      ) : (
        <SourcesPanel
          isOpen={isSourcesOpen}
          onClose={onCloseSources}
          sources={activeSources}
        />
      )}
    </div>
  );
}
