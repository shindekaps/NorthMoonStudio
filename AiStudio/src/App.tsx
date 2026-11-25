import { useState, useEffect, useRef } from "react";
import {
  Sidebar,
  Composer,
  UserMessage,
  AssistantMessage,
  CodeBlock,
  CitationChip,
  ToolCallCard,
  SourcesPanel,
  ModelSelector,
  ApprovalDialog,
  Toast,
  Button,
} from "./components";
import type {
  Conversation,
  Message,
  DocumentItem,
  MemoryRule,
  FeedbackLogItem,
  AppSettings,
  Citation,
  ToolCall,
} from "./types";
import { storageService } from "./services/storage";
import { ollamaService, type OllamaModel } from "./services/ollama";
import { ragService } from "./services/rag";
import { toolsService } from "./services/tools";
import { apiService } from "./services/api";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Pages
import { DocumentsPage } from "./pages/DocumentsPage";
import { MemoryPage } from "./pages/MemoryPage";
import { FeedbackReviewPage } from "./pages/FeedbackReviewPage";
import { SettingsPage } from "./pages/SettingsPage";
import { DesignSystemPage } from "./pages/DesignSystemPage";

// Icons
import {
  Moon,
  Sun,
  Layout,
  Layers,
  BookOpen,
  Menu,
  Database,
  ThumbsUp,
  Settings as SettingsIcon,
  Sparkles,
  ArrowDown,
} from "lucide-react";
import "./App.css";

export function App() {
  // Navigation & UI States
  const [activeTab, setActiveTab] = useState<
    "chat" | "documents" | "memory" | "feedback" | "settings" | "design"
  >("chat");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [isSourcesOpen, setIsSourcesOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [toastNotification, setToastNotification] = useState<{
    status: "success" | "warning" | "error" | "info";
    message: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);

  // Core Data States (persisted via localStorage)
  const [conversations, setConversations] = useState<Conversation[]>(() =>
    storageService.getConversations(),
  );
  const [activeConversationId, setActiveConversationId] = useState<string>(() =>
    storageService.getActiveConversationId(),
  );
  const [documents, setDocuments] = useState<DocumentItem[]>(() =>
    storageService.getDocuments(),
  );
  const [memoryRules, setMemoryRules] = useState<MemoryRule[]>(() =>
    storageService.getMemoryRules(),
  );
  const [feedbackLogs, setFeedbackLogs] = useState<FeedbackLogItem[]>(() =>
    storageService.getFeedbackLogs(),
  );
  const [settings, setSettings] = useState<AppSettings>(() =>
    storageService.getSettings(),
  );

  // Runtime & Model States
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [, setIsOllamaConnected] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [pendingToolApproval, setPendingToolApproval] = useState<ToolCall | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  // Refs
  const abortControllerRef = useRef<AbortController | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);

  // Current Active Conversation
  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) || conversations[0];

  // Theme synchronization
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  // Load models on startup
  useEffect(() => {
    loadModels();
    syncBackendIfAvailable();
  }, []);

  const syncBackendIfAvailable = async () => {
    const isAvailable = await apiService.isBackendAvailable();
    if (isAvailable) {
      try {
        const [backendConvs, backendDocs, backendRules, backendFeedback] = await Promise.all([
          apiService.getConversations(),
          apiService.getDocuments(),
          apiService.getMemoryRules(),
          apiService.getFeedbackLogs(),
        ]);
        if (backendConvs.length > 0) {
          setConversations(backendConvs);
          storageService.saveConversations(backendConvs);
          if (!backendConvs.some((c) => c.id === activeConversationId)) {
            setActiveConversationId(backendConvs[0].id);
            storageService.setActiveConversationId(backendConvs[0].id);
          }
        } else {
          // Initialize first conversation in backend DB
          const initConv = await apiService.createConversation({
            title: "New chat",
            model: settings.defaultModel || "qwen2.5-coder:7b",
            category: "Today",
          });
          setConversations([initConv]);
          setActiveConversationId(initConv.id);
          storageService.saveConversations([initConv]);
          storageService.setActiveConversationId(initConv.id);
        }
        if (backendDocs.length > 0) setDocuments(backendDocs);
        if (backendRules.length > 0) setMemoryRules(backendRules);
        if (backendFeedback.length > 0) setFeedbackLogs(backendFeedback);
      } catch {
        // Fall back to local storage
      }
    }
  };

  const loadModels = async () => {
    try {
      const backendRes = await apiService.getModels();
      let rawModels: OllamaModel[] = [];
      let isConnected = false;

      if (backendRes.isConnected && backendRes.models.length > 0) {
        rawModels = backendRes.models;
        isConnected = true;
      } else {
        const directRes = await ollamaService.fetchModels();
        rawModels = directRes.models;
        isConnected = directRes.isConnected;
      }

      setIsOllamaConnected(isConnected);

      // Only chat models in model selector (filter out pure embedding models like nomic-embed-text)
      const chatModels = rawModels.filter(
        (m) => m.isChatModel !== false && !m.name.includes("embed"),
      );

      setModels(chatModels);

      if (chatModels.length > 0 && activeConversation) {
        if (!chatModels.some((m) => m.id === activeConversation.model)) {
          const firstModel = chatModels[0].id;
          const updated = { ...activeConversation, model: firstModel };
          setConversations((prev) =>
            prev.map((c) => (c.id === updated.id ? updated : c)),
          );
          storageService.saveConversations(conversations);
        }
      }

      if (!isConnected) {
        showToast(
          "warning",
          "Can't reach Ollama on :11434. Make sure 'ollama serve' is running.",
          "Retry",
          () => loadModels(),
        );
      }
    } catch (err: any) {
      console.error("Failed to load models:", err);
    }
  };

  // Keyboard Shortcuts (Ctrl+K, Ctrl+Shift+S, Esc, /)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+K -> New chat
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        handleNewChat();
      }
      // Ctrl+Shift+S -> Toggle sidebar
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        setIsMobileMenuOpen((prev) => !prev);
      }
      // Esc -> Stop streaming or close modals
      if (e.key === "Escape") {
        if (isStreaming) {
          handleStopStreaming();
        }
        if (pendingToolApproval) {
          setPendingToolApproval(null);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isStreaming, pendingToolApproval]);

  const showToast = (
    status: "success" | "warning" | "error" | "info",
    message: string,
    actionLabel?: string,
    onAction?: () => void,
  ) => {
    setToastNotification({ status, message, actionLabel, onAction });
    if (status !== "error") {
      setTimeout(() => {
        setToastNotification(null);
      }, 5000);
    }
  };

  // Switch Conversation
  const handleSelectSession = (id: string) => {
    setActiveConversationId(id);
    storageService.setActiveConversationId(id);
    setActiveTab("chat");
    setIsMobileMenuOpen(false);
  };

  // New Chat
  const handleNewChat = async () => {
    const newId = `conv-${Date.now()}`;
    const model = activeConversation?.model || settings.defaultModel || "qwen2.5-coder:7b";
    const newConv: Conversation = {
      id: newId,
      title: "New chat",
      category: "Today",
      model,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [],
    };

    const next = [newConv, ...conversations];
    setConversations(next);
    storageService.saveConversations(next);
    setActiveConversationId(newId);
    storageService.setActiveConversationId(newId);
    setActiveTab("chat");
    setIsMobileMenuOpen(false);

    try {
      await apiService.createConversation({
        id: newId,
        title: "New chat",
        model,
        category: "Today",
      });
    } catch {
      // Offline fallback
    }
  };

  // Auto-scroll logic (scroll only if within 80px from bottom)
  const handleScroll = () => {
    if (!scrollAreaRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollAreaRef.current;
    const distFromBottom = scrollHeight - (scrollTop + clientHeight);
    setShowScrollBottom(distFromBottom > 80);
  };

  const scrollToBottom = (smooth = true) => {
    if (scrollAreaRef.current) {
      scrollAreaRef.current.scrollTo({
        top: scrollAreaRef.current.scrollHeight,
        behavior: smooth ? "smooth" : "auto",
      });
    }
  };

  // Send Message & Trigger Generation
  const handleSendMessage = async (text: string) => {
    if (!text.trim() || isStreaming) return;

    const userMsgId = `msg-${Date.now()}`;
    const userMessage: Message = {
      id: userMsgId,
      role: "user",
      content: text.trim(),
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    // Auto-title conversation on first message
    let updatedTitle = activeConversation.title;
    if (activeConversation.messages.length === 0 || activeConversation.title === "New chat") {
      updatedTitle = text.length > 36 ? text.slice(0, 36) + "..." : text;
    }

    // Prepare Assistant Message placeholder
    const assistantMsgId = `msg-${Date.now() + 1}`;
    const assistantMessage: Message = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    const nextMessages = [...activeConversation.messages, userMessage, assistantMessage];
    const updatedConv: Conversation = {
      ...activeConversation,
      title: updatedTitle,
      updatedAt: new Date().toISOString(),
      messages: nextMessages,
    };

    const nextConversations = conversations.map((c) =>
      c.id === updatedConv.id ? updatedConv : c,
    );
    setConversations(nextConversations);
    storageService.saveConversations(nextConversations);

    // Scroll to bottom
    setTimeout(() => scrollToBottom(false), 50);

    // Step 3: Stream Assistant Response
    setIsStreaming(true);
    abortControllerRef.current = new AbortController();

    const isBackend = await apiService.isBackendAvailable();
    const isRagEnabled = settings.ragEnabled !== false;

    if (isBackend) {
      let streamedContent = "";
      await apiService.streamChat({
        conversationId: activeConversation.id,
        message: text.trim(),
        model: activeConversation.model || settings.defaultModel,
        temperature: settings.temperature,
        systemPrompt: settings.systemPrompt,
        ragEnabled: isRagEnabled,
        signal: abortControllerRef.current.signal,
        onChunk: (delta: string) => {
          streamedContent += delta;
          setConversations((prev) =>
            prev.map((c) => {
              if (c.id !== updatedConv.id) return c;
              const msgs = c.messages.map((m) =>
                m.id === assistantMsgId ? { ...m, content: streamedContent } : m,
              );
              return { ...c, messages: msgs };
            }),
          );
          if (!showScrollBottom) {
            scrollToBottom(true);
          }
        },
        onCitations: (citationsList) => {
          if (citationsList && citationsList.length > 0) {
            setIsSourcesOpen(true);
            setConversations((prev) =>
              prev.map((c) => {
                if (c.id !== updatedConv.id) return c;
                const msgs = c.messages.map((m) =>
                  m.id === assistantMsgId ? { ...m, citations: citationsList } : m,
                );
                return { ...c, messages: msgs };
              }),
            );
          }
        },
        onToolCall: (tool) => {
          setConversations((prev) =>
            prev.map((c) => {
              if (c.id !== updatedConv.id) return c;
              const msgs = c.messages.map((m) =>
                m.id === assistantMsgId ? { ...m, toolCalls: [tool] } : m,
              );
              return { ...c, messages: msgs };
            }),
          );
        },
        onDone: () => {
          setIsStreaming(false);
          abortControllerRef.current = null;
          // Refresh conversations from backend SQLite database
          apiService.getConversations().then((backendConvs) => {
            if (backendConvs && backendConvs.length > 0) {
              setConversations(backendConvs);
              storageService.saveConversations(backendConvs);
            }
          }).catch(() => {});
        },
        onError: (err) => {
          setIsStreaming(false);
          abortControllerRef.current = null;
          showToast("error", err.message);
        },
      });
      return;
    }

    // Client-side fallback if backend is offline
    const detectedTool = toolsService.detectToolCall(text);
    if (detectedTool && detectedTool.requiresApproval) {
      setPendingToolApproval(detectedTool);
    }

    const citations: Citation[] = isRagEnabled
      ? ragService.searchDocuments(text, documents)
      : [];
    if (citations.length > 0) {
      setIsSourcesOpen(true);
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== updatedConv.id) return c;
          const msgs = c.messages.map((m) =>
            m.id === assistantMsgId ? { ...m, citations } : m,
          );
          return { ...c, messages: msgs };
        }),
      );
    }

    const activeRules = settings.memoryEnabled
      ? memoryRules.filter((r) => r.enabled).map((r) => r.rule)
      : [];

    let combinedSystemPrompt = settings.systemPrompt;
    if (activeRules.length > 0) {
      combinedSystemPrompt += `\n\nUser Preferences & Memory Rules:\n- ${activeRules.join("\n- ")}`;
    }
    if (citations.length > 0) {
      combinedSystemPrompt += `\n\nRelevant Document Passages:\n${citations
        .map((c) => `[Source: ${c.source}, Page: ${c.page}]: ${c.excerpt}`)
        .join("\n")}`;
    }

    const chatHistory = nextMessages
      .slice(0, -1)
      .map((m) => ({ role: m.role, content: m.content }));

    let clientStreamedContent = "";

    await ollamaService.streamChat({
      model: activeConversation.model || settings.defaultModel,
      messages: chatHistory,
      systemPrompt: combinedSystemPrompt,
      temperature: settings.temperature,
      signal: abortControllerRef.current.signal,
      onChunk: (delta: string) => {
        clientStreamedContent += delta;
        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== updatedConv.id) return c;
            const msgs = c.messages.map((m) =>
              m.id === assistantMsgId ? { ...m, content: clientStreamedContent } : m,
            );
            return { ...c, messages: msgs };
          }),
        );
        if (!showScrollBottom) {
          scrollToBottom(true);
        }
      },
      onDone: () => {
        setIsStreaming(false);
        abortControllerRef.current = null;

        if (detectedTool && !detectedTool.requiresApproval) {
          toolsService.definitions.calculator
            .execute(detectedTool.args as any)
            .then(({ result }) => {
              setConversations((prev) =>
                prev.map((c) => {
                  if (c.id !== updatedConv.id) return c;
                  const msgs = c.messages.map((m) => {
                    if (m.id !== assistantMsgId) return m;
                    const tools = m.toolCalls?.map((t) =>
                      t.id === detectedTool.id
                        ? { ...t, status: "done" as const, duration: "0.2 s", result }
                        : t,
                    );
                    return { ...m, toolCalls: tools };
                  });
                  return { ...c, messages: msgs };
                }),
              );
            });
        }

        setConversations((latest) => {
          storageService.saveConversations(latest);
          return latest;
        });
      },
      onError: (err) => {
        setIsStreaming(false);
        abortControllerRef.current = null;
        showToast("error", err.message);
      },
    });
  };

  // Stop Generation
  const handleStopStreaming = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setIsStreaming(false);
    }
  };

  // Regenerate Last Answer
  const handleRegenerate = () => {
    if (activeConversation.messages.length < 2 || isStreaming) return;
    const lastUserMsg = [...activeConversation.messages]
      .reverse()
      .find((m) => m.role === "user");
    if (lastUserMsg) {
      // Remove last assistant message
      const trimmed = activeConversation.messages.slice(0, -1);
      const updatedConv = { ...activeConversation, messages: trimmed };
      setConversations((prev) =>
        prev.map((c) => (c.id === updatedConv.id ? updatedConv : c)),
      );
      handleSendMessage(lastUserMsg.content);
    }
  };

  // Tool Approval Dialog Actions
  const handleApproveTool = async () => {
    if (!pendingToolApproval) return;
    const tool = pendingToolApproval;
    setPendingToolApproval(null);

    const { result } = await toolsService.definitions.write_file.execute(
      tool.args as any,
    );

    // Append tool result into conversation
    const toolMsg: Message = {
      id: `msg-${Date.now()}`,
      role: "assistant",
      content: `Tool \`${tool.toolName}\` execution approved and finished.`,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      toolCalls: [
        {
          ...tool,
          status: "done",
          duration: "0.35 s",
          result,
        },
      ],
    };

    const next = [...activeConversation.messages, toolMsg];
    const updated = { ...activeConversation, messages: next };
    const nextConvs = conversations.map((c) => (c.id === updated.id ? updated : c));
    setConversations(nextConvs);
    storageService.saveConversations(nextConvs);
    showToast("success", "Tool executed successfully");
  };

  const handleDenyTool = () => {
    if (!pendingToolApproval) return;
    const tool = pendingToolApproval;
    setPendingToolApproval(null);

    const toolMsg: Message = {
      id: `msg-${Date.now()}`,
      role: "assistant",
      content: `Tool \`${tool.toolName}\` execution was denied by user.`,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      toolCalls: [
        {
          ...tool,
          status: "failed",
          errorMessage: "Denied by user",
        },
      ],
    };

    const next = [...activeConversation.messages, toolMsg];
    const updated = { ...activeConversation, messages: next };
    const nextConvs = conversations.map((c) => (c.id === updated.id ? updated : c));
    setConversations(nextConvs);
    storageService.saveConversations(nextConvs);
    showToast("info", "Tool execution denied");
  };

  // Feedback Submission (Thumbs Up / Down)
  const handleFeedback = (
    messageId: string,
    ratingType: "good" | "needs_work",
    correctedAnswer?: string,
  ) => {
    const msg = activeConversation.messages.find((m) => m.id === messageId);
    if (!msg) return;

    const userPrompt =
      activeConversation.messages
        .slice(0, activeConversation.messages.indexOf(msg))
        .reverse()
        .find((m) => m.role === "user")?.content || "";

    const rating: 1 | -1 = ratingType === "good" ? 1 : -1;

    const feedbackEntry: FeedbackLogItem = {
      id: `fb-${Date.now()}`,
      conversationId: activeConversation.id,
      messageId: msg.id,
      createdAt: new Date().toISOString(),
      model: activeConversation.model || settings.defaultModel,
      systemPrompt: settings.systemPrompt,
      userPrompt,
      modelAnswer: msg.content,
      rating,
      correctedAnswer,
      approvedForTraining: rating === 1,
      containsSensitive: false,
    };

    storageService.saveFeedbackLog(feedbackEntry);
    setFeedbackLogs(storageService.getFeedbackLogs());

    // Persist feedback to backend SQLite database for training data curation
    apiService
      .createFeedback({
        conversationId: activeConversation.id,
        messageId: msg.id,
        model: activeConversation.model || settings.defaultModel,
        systemPrompt: settings.systemPrompt,
        userPrompt,
        modelAnswer: msg.content,
        rating,
        correctedAnswer,
      })
      .then((saved) => {
        if (saved?.id) {
          setFeedbackLogs((prev) =>
            prev.map((f) => (f.id === feedbackEntry.id ? { ...f, id: String(saved.id) } : f)),
          );
        }
      })
      .catch(() => {});

    // Update message state
    const nextMsgs = activeConversation.messages.map((m) =>
      m.id === messageId
        ? {
            ...m,
            feedback: {
              rating,
              correctedAnswer,
              submittedAt: new Date().toISOString(),
            },
          }
        : m,
    );

    const updatedConv = { ...activeConversation, messages: nextMsgs };
    const nextConvs = conversations.map((c) =>
      c.id === updatedConv.id ? updatedConv : c,
    );
    setConversations(nextConvs);
    storageService.saveConversations(nextConvs);

    showToast("success", "Feedback saved", "Undo", () => {
      // Revert feedback
      const reverted = feedbackLogs.filter((f) => f.messageId !== messageId);
      setFeedbackLogs(reverted);
      localStorage.setItem("myai_feedback_logs_v1", JSON.stringify(reverted));
      showToast("info", "Feedback reverted");
    });
  };

  // Sources Data for the active conversation
  const activeSources =
    activeConversation.messages
      .flatMap((m) => m.citations || [])
      .map((c) => ({
        id: `${c.source}-${c.page}-${c.index}`,
        index: c.index,
        fileName: c.source,
        page: typeof c.page === "number" ? c.page : 1,
        highlightedSnippet:
          c.excerpt || "Verified supporting passage from the indexed local document.",
      })) || [];

  return (
    <div className="app-root">
      {/* Universal Control Topbar */}
      <header className="global-topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="mobile-nav-toggle"
            onClick={() => setIsMobileMenuOpen(true)}
            aria-label="Open sidebar"
          >
            <Menu size={18} />
          </button>

          <div className="brand-logo" onClick={() => setActiveTab("chat")} role="button">
            MyAI Studio
          </div>

          <nav className="topbar-nav">
            <button
              type="button"
              className={`topbar-nav-btn ${activeTab === "chat" ? "active" : ""}`}
              onClick={() => setActiveTab("chat")}
            >
              <Layout size={14} />
              <span>Chat</span>
            </button>
            <button
              type="button"
              className={`topbar-nav-btn ${activeTab === "documents" ? "active" : ""}`}
              onClick={() => setActiveTab("documents")}
            >
              <Database size={14} />
              <span>RAG Admin ({documents.length})</span>
            </button>
            <button
              type="button"
              className={`topbar-nav-btn ${activeTab === "memory" ? "active" : ""}`}
              onClick={() => setActiveTab("memory")}
            >
              <Database size={14} />
              <span>Memory ({memoryRules.filter((r) => r.enabled).length})</span>
            </button>
            <button
              type="button"
              className={`topbar-nav-btn ${activeTab === "feedback" ? "active" : ""}`}
              onClick={() => setActiveTab("feedback")}
            >
              <ThumbsUp size={14} />
              <span>Feedback ({feedbackLogs.length})</span>
            </button>
            <button
              type="button"
              className={`topbar-nav-btn ${activeTab === "design" ? "active" : ""}`}
              onClick={() => setActiveTab("design")}
            >
              <Layers size={14} />
              <span>Design System</span>
            </button>
          </nav>
        </div>

        <div className="topbar-right">
          {activeTab === "chat" && (
            <>
              <button
                type="button"
                className={`topbar-rag-pill ${settings.ragEnabled !== false ? "active" : "off"}`}
                onClick={() => {
                  const nextVal = settings.ragEnabled === false;
                  const nextSettings = { ...settings, ragEnabled: nextVal };
                  setSettings(nextSettings);
                  storageService.saveSettings(nextSettings);
                  showToast(
                    "info",
                    nextVal
                      ? "RAG Grounding enabled (searching LanceDB)"
                      : "RAG Grounding paused (pure model mode)",
                  );
                }}
                aria-pressed={settings.ragEnabled !== false}
                title={
                  settings.ragEnabled !== false
                    ? `RAG Grounding is ON (${documents.length} docs). Click to pause vector search.`
                    : "RAG Grounding is OFF (pure model mode). Click to enable vector search."
                }
                aria-label="Toggle RAG Grounding"
              >
                <span className="rag-pill-dot" />
                <Database size={13} />
                <span>
                  {settings.ragEnabled !== false
                    ? `RAG: ON (${documents.length})`
                    : "RAG: OFF"}
                </span>
              </button>

              <ModelSelector
                models={models}
                selectedModelId={activeConversation.model}
                onSelectModel={(m) => {
                  const updated = { ...activeConversation, model: m.id };
                  const next = conversations.map((c) => (c.id === updated.id ? updated : c));
                  setConversations(next);
                  storageService.saveConversations(next);
                  apiService
                    .updateConversation(activeConversation.id, { model: m.id })
                    .catch(() => {});
                }}
              />

              <button
                type="button"
                className={`topbar-sources-btn ${isSourcesOpen ? "active" : ""}`}
                onClick={() => setIsSourcesOpen(!isSourcesOpen)}
                title="Toggle sources panel"
                aria-label="Toggle sources panel"
              >
                <BookOpen size={16} />
                <span>Sources ({activeSources.length})</span>
              </button>
            </>
          )}

          <Button
            variant="quiet"
            onClick={() => setActiveTab("settings")}
            aria-label="Settings"
            title="Settings"
          >
            <SettingsIcon size={16} />
          </Button>

          <Button
            variant="quiet"
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
          >
            {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
          </Button>
        </div>
      </header>

      {/* Main Workspace Views */}
      {activeTab === "documents" ? (
        <main className="tab-view-wrapper">
          <DocumentsPage
            documents={documents}
            onDocumentsChange={(next) => setDocuments(next)}
          />
        </main>
      ) : activeTab === "memory" ? (
        <main className="tab-view-wrapper">
          <MemoryPage
            memoryRules={memoryRules}
            onRulesChange={(next) => setMemoryRules(next)}
            memoryEnabled={settings.memoryEnabled}
            onToggleMemoryEnabled={(enabled) => {
              const updated = { ...settings, memoryEnabled: enabled };
              setSettings(updated);
              storageService.saveSettings(updated);
            }}
          />
        </main>
      ) : activeTab === "feedback" ? (
        <main className="tab-view-wrapper">
          <FeedbackReviewPage
            feedbackLogs={feedbackLogs}
            onLogsChange={(next) => setFeedbackLogs(next)}
          />
        </main>
      ) : activeTab === "settings" ? (
        <main className="tab-view-wrapper">
          <SettingsPage
            settings={settings}
            onSettingsChange={(next) => setSettings(next)}
            onRefreshModels={loadModels}
          />
        </main>
      ) : activeTab === "design" ? (
        <main className="tab-view-wrapper">
          <DesignSystemPage />
        </main>
      ) : (
        /* Chat View (Quiet Workbench) */
        <div className="workbench-layout">
          <Sidebar
            sessions={conversations.map((c) => ({
              id: c.id,
              title: c.title,
              category: c.category,
            }))}
            activeSessionId={activeConversationId}
            onSelectSession={handleSelectSession}
            onNewChat={handleNewChat}
            onOpenMemory={() => setActiveTab("memory")}
            onOpenSettings={() => setActiveTab("settings")}
            isOpenMobile={isMobileMenuOpen}
            onCloseMobile={() => setIsMobileMenuOpen(false)}
          />

          <main className="conversation-column">
            <div
              className="messages-scroll-area"
              ref={scrollAreaRef}
              onScroll={handleScroll}
            >
              <div className="conversation-content">
                {activeConversation.messages.length === 0 ? (
                  /* Empty Chat State (Design Spec 5.5 & 9) */
                  <div className="empty-chat-state">
                    <div className="empty-chat-icon">
                      <Sparkles size={32} />
                    </div>
                    <h1 className="empty-chat-title">What are you working on?</h1>
                    <p className="empty-chat-hint">Everything stays on this computer.</p>

                    <div className="starter-prompts-grid">
                      <button
                        type="button"
                        className="starter-prompt-card"
                        onClick={() =>
                          handleSendMessage("Explain this error: TypeError: unsupported operand type(s) for +: 'int' and 'str'")
                        }
                      >
                        <span className="starter-prompt-label">Explain this error</span>
                        <span className="starter-prompt-sub">Debug Python type errors</span>
                      </button>

                      <button
                        type="button"
                        className="starter-prompt-card"
                        onClick={() =>
                          handleSendMessage("What are the key merge validation rules described in Report.pdf?")
                        }
                      >
                        <span className="starter-prompt-label">Ask about a PDF</span>
                        <span className="starter-prompt-sub">Retrieve passages with page citations</span>
                      </button>

                      <button
                        type="button"
                        className="starter-prompt-card"
                        onClick={() =>
                          handleSendMessage("Review my code: def merge(a, b): return a + b")
                        }
                      >
                        <span className="starter-prompt-label">Review my code</span>
                        <span className="starter-prompt-sub">Check edge cases and best practices</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Message History */
                  activeConversation.messages.map((message, idx) => {
                    const isLatest = idx === activeConversation.messages.length - 1;

                    if (message.role === "user") {
                      return (
                        <UserMessage
                          key={message.id}
                          content={message.content}
                          onEdit={() => {
                            // Pre-fill composer with this message
                            // In real workflow user can edit and resend
                          }}
                        />
                      );
                    }

                    return (
                      <AssistantMessage
                        key={message.id}
                        modelName={activeConversation.model}
                        isStreaming={isStreaming && isLatest}
                        isLatest={isLatest}
                        onRegenerate={isLatest ? handleRegenerate : undefined}
                        onFeedback={(type) => handleFeedback(message.id, type)}
                      >
                        {/* Tool Calls if attached */}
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

                        {/* Text Content */}
                        <div className="msg-text-formatted">
                          {message.content ? (
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              components={{
                                code({ className, children, ...props }: any) {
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
                                pre({ children }: any) {
                                  return <>{children}</>;
                                },
                              }}
                            >
                              {message.content}
                            </ReactMarkdown>
                          ) : isStreaming ? (
                            <span className="generating-hint">Thinking...</span>
                          ) : null}
                        </div>

                        {/* Citations if available */}
                        {message.citations && message.citations.length > 0 && (
                          <div className="citations-row">
                            {message.citations.map((c) => (
                              <CitationChip
                                key={c.index}
                                index={c.index}
                                source={c.source}
                                page={c.page}
                                onClick={() => setIsSourcesOpen(true)}
                              />
                            ))}
                          </div>
                        )}
                      </AssistantMessage>
                    );
                  })
                )}
              </div>
            </div>

            {/* Jump to latest button (spec section 8) */}
            {showScrollBottom && (
              <button
                type="button"
                className="btn-jump-latest"
                onClick={() => scrollToBottom(true)}
                aria-label="Jump to latest message"
              >
                <ArrowDown size={14} />
                <span>Jump to latest</span>
              </button>
            )}

            {/* Sticky Bottom Composer */}
            <div className="composer-sticky-bottom">
              <div className="composer-measure-wrap">
                <Composer
                  isStreaming={isStreaming}
                  placeholder={
                    settings.ragEnabled !== false
                      ? "Ask anything (grounded in your knowledge base)..."
                      : "Ask anything (pure model mode — RAG off)..."
                  }
                  onSend={handleSendMessage}
                  onStop={handleStopStreaming}
                  onAttach={() => setActiveTab("documents")}
                />
              </div>
            </div>
          </main>

          {/* Sources Panel */}
          <SourcesPanel
            isOpen={isSourcesOpen}
            onClose={() => setIsSourcesOpen(false)}
            sources={activeSources}
          />
        </div>
      )}

      {/* Security Tool Approval Dialog (Roadmap Week 6 & Spec 7.11) */}
      <ApprovalDialog
        isOpen={Boolean(pendingToolApproval)}
        toolName={pendingToolApproval?.toolName || ""}
        description={`The assistant wants to execute tool '${pendingToolApproval?.toolName}'. This consequential action requires your explicit approval.`}
        details={pendingToolApproval?.args as any}
        onDeny={handleDenyTool}
        onAllowOnce={handleApproveTool}
      />

      {/* Floating Status Toast */}
      {toastNotification && (
        <div className="floating-toast-container">
          <Toast
            status={toastNotification.status}
            message={toastNotification.message}
            actionLabel={toastNotification.actionLabel}
            onAction={toastNotification.onAction}
            onDismiss={() => setToastNotification(null)}
          />
        </div>
      )}
    </div>
  );
}

export default App;
