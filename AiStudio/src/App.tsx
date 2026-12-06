import { useState, useCallback } from "react";
import { ApprovalDialog, ChatWorkbench, Toast, Topbar } from "./components";
import {
  useAppData,
  useAutoScroll,
  useChatStream,
  useKeyboardShortcuts,
  useModels,
  useTheme,
  useToast,
} from "./hooks";
import { DesignSystemPage } from "./pages/DesignSystemPage";
import { DocumentsPage } from "./pages/DocumentsPage";
import { FeedbackReviewPage } from "./pages/FeedbackReviewPage";
import { MemoryPage } from "./pages/MemoryPage";
import { SettingsPage } from "./pages/SettingsPage";
import type { AppTab, GeneratedAttachment } from "./types";
import "./App.css";

/**
 * Root application shell that composes workspace state hooks, navigation,
 * global overlays (tool approval & toast notifications), and active view pages.
 */
export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("chat");
  const [isSourcesOpen, setIsSourcesOpen] = useState(false);
  const [activeArtifact, setActiveArtifact] = useState<GeneratedAttachment | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const { theme, toggleTheme } = useTheme("dark");
  const { toastNotification, showToast, dismissToast } = useToast();
  const { scrollAreaRef, showScrollBottom, handleScroll, scrollToBottom } = useAutoScroll();

  const {
    conversations,
    setConversations,
    activeConversationId,
    activeConversation,
    activeSources,
    documents,
    setDocuments,
    memoryRules,
    setMemoryRules,
    feedbackLogs,
    setFeedbackLogs,
    settings,
    setSettings,
    selectSession,
    createNewChat,
    renameConversation,
    deleteConversation,
    updateConversationModel,
    ensureValidModel,
    toggleRagEnabled,
    toggleMemoryEnabled,
    submitFeedback,
  } = useAppData({ showToast });

  const { models, loadModels } = useModels({
    activeModel: activeConversation?.model,
    onEnsureValidModel: ensureValidModel,
    showToast,
  });

  const {
    isStreaming,
    pendingToolApproval,
    setPendingToolApproval,
    sendMessage,
    stopStreaming,
    regenerateLastMessage,
    approveTool,
    denyTool,
  } = useChatStream({
    activeConversation,
    activeArtifactId: activeArtifact?.id,
    setConversations,
    documents,
    setDocuments,
    memoryRules,
    settings,
    showScrollBottom,
    scrollToBottom,
    onArtifactUpdated: (updatedAtt) => {
      setActiveArtifact((curr) =>
        curr && curr.id === updatedAtt.id ? { ...curr, ...updatedAtt } : curr,
      );
    },
    showToast,
  });

  const handleSelectSession = useCallback(
    (id: string) => {
      selectSession(id);
      setActiveTab("chat");
      setIsMobileMenuOpen(false);
      setIsSourcesOpen(false);
      setActiveArtifact(null);
    },
    [selectSession],
  );

  const handleNewChat = useCallback(() => {
    void createNewChat();
    setActiveTab("chat");
    setIsMobileMenuOpen(false);
    setIsSourcesOpen(false);
    setActiveArtifact(null);
  }, [createNewChat]);

  useKeyboardShortcuts({
    isStreaming,
    hasPendingApproval: Boolean(pendingToolApproval),
    onNewChat: handleNewChat,
    onToggleMobileMenu: () => setIsMobileMenuOpen((prev) => !prev),
    onStopStreaming: stopStreaming,
    onDismissApproval: () => setPendingToolApproval(null),
  });

  return (
    <div className="app-root">
      <Topbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
        documentsCount={documents.length}
        activeMemoryCount={memoryRules.filter((r) => r.enabled).length}
        feedbackCount={feedbackLogs.length}
        ragEnabled={settings.ragEnabled !== false}
        onToggleRag={toggleRagEnabled}
        models={models}
        selectedModelId={activeConversation.model}
        onSelectModel={async (m) => {
          await updateConversationModel(m.id);
          void loadModels();
        }}
        isSourcesOpen={isSourcesOpen && activeSources.length > 0}
        sourcesCount={activeSources.length}
        onToggleSources={() => {
          setActiveArtifact(null);
          setIsSourcesOpen((prev) => !prev);
        }}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {activeTab === "documents" ? (
        <main className="tab-view-wrapper">
          <DocumentsPage documents={documents} onDocumentsChange={setDocuments} />
        </main>
      ) : activeTab === "memory" ? (
        <main className="tab-view-wrapper">
          <MemoryPage
            memoryRules={memoryRules}
            onRulesChange={setMemoryRules}
            memoryEnabled={settings.memoryEnabled}
            onToggleMemoryEnabled={toggleMemoryEnabled}
          />
        </main>
      ) : activeTab === "feedback" ? (
        <main className="tab-view-wrapper">
          <FeedbackReviewPage feedbackLogs={feedbackLogs} onLogsChange={setFeedbackLogs} />
        </main>
      ) : activeTab === "settings" ? (
        <main className="tab-view-wrapper">
          <SettingsPage
            settings={settings}
            onSettingsChange={setSettings}
            onRefreshModels={loadModels}
          />
        </main>
      ) : activeTab === "design" ? (
        <main className="tab-view-wrapper">
          <DesignSystemPage />
        </main>
      ) : (
        <ChatWorkbench
          conversations={conversations}
          activeConversation={activeConversation}
          activeConversationId={activeConversationId}
          documents={documents}
          activeSources={activeSources}
          isStreaming={isStreaming}
          ragEnabled={settings.ragEnabled !== false}
          isSourcesOpen={isSourcesOpen && activeSources.length > 0}
          activeArtifact={activeArtifact}
          isMobileMenuOpen={isMobileMenuOpen}
          showScrollBottom={showScrollBottom}
          scrollAreaRef={scrollAreaRef}
          onScroll={handleScroll}
          onScrollToBottom={() => scrollToBottom(true)}
          onSelectSession={handleSelectSession}
          onNewChat={handleNewChat}
          onRenameSession={(id, title) => {
            void renameConversation(id, title);
          }}
          onDeleteSession={(id) => {
            setIsSourcesOpen(false);
            setActiveArtifact(null);
            void deleteConversation(id);
          }}
          onOpenMemory={() => setActiveTab("memory")}
          onOpenSettings={() => setActiveTab("settings")}
          onCloseMobileMenu={() => setIsMobileMenuOpen(false)}
          onCloseSources={() => setIsSourcesOpen(false)}
          onOpenArtifact={(att) => {
            setIsSourcesOpen(false);
            setActiveArtifact(att);
          }}
          onCloseArtifact={() => setActiveArtifact(null)}
          onArtifactChange={(updated) => setActiveArtifact(updated)}
          onSendMessage={sendMessage}
          onStopStreaming={stopStreaming}
          onRegenerate={regenerateLastMessage}
          onFeedback={submitFeedback}
        />
      )}

      <ApprovalDialog
        isOpen={Boolean(pendingToolApproval)}
        toolName={pendingToolApproval?.toolName || ""}
        description={`The assistant wants to execute tool '${pendingToolApproval?.toolName}'. This consequential action requires your explicit approval.`}
        details={pendingToolApproval?.args as Record<string, string | number> | undefined}
        onDeny={denyTool}
        onAllowOnce={approveTool}
      />

      {toastNotification && (
        <div className="floating-toast-container">
          <Toast
            status={toastNotification.status}
            message={toastNotification.message}
            actionLabel={toastNotification.actionLabel}
            onAction={toastNotification.onAction}
            onDismiss={dismissToast}
          />
        </div>
      )}
    </div>
  );
}

export default App;
