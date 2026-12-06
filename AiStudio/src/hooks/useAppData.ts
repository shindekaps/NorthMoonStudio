import { useState, useEffect, useCallback, useMemo } from "react";
import { apiService } from "../services/api";
import { getCitationAccuracy } from "../services/rag";
import { storageService } from "../services/storage";
import type {
  AppSettings,
  Conversation,
  DocumentItem,
  FeedbackLogItem,
  MemoryRule,
  SourceItem,
  ToastNotification,
} from "../types";

export interface UseAppDataOptions {
  showToast: (
    status: ToastNotification["status"],
    message: string,
    actionLabel?: string,
    onAction?: () => void,
  ) => void;
}

/**
 * Centralizes persisted application data (conversations, documents, memory rules,
 * feedback logs, and settings) with localStorage caching and NestJS backend sync.
 */
export function useAppData({ showToast }: UseAppDataOptions) {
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

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) || conversations[0],
    [conversations, activeConversationId],
  );

  /**
   * Flattens and deduplicates RAG citations across messages in the active
   * conversation only (excluding image-generation turns where RAG isn't used).
   */
  const activeSources = useMemo<SourceItem[]>(() => {
    if (!activeConversation?.messages?.length) return [];

    const seenIndex = new Map<string, number>();
    const uniqueSources: SourceItem[] = [];

    for (const msg of activeConversation.messages) {
      const isImageGenMsg =
        msg.toolCalls?.some((t) => t.toolName === "generate_image") ?? false;
      if (isImageGenMsg || !msg.citations?.length) continue;

      for (const c of msg.citations) {
        const page = typeof c.page === "number" ? c.page : 1;
        const snippet =
          c.excerpt || "Verified supporting passage from the indexed local document.";
        const accuracy = getCitationAccuracy(c);
        const dedupeKey = `${c.source}::${page}::${snippet}`;
        const existingIdx = seenIndex.get(dedupeKey);
        if (existingIdx !== undefined) {
          const prevAccuracy = uniqueSources[existingIdx].accuracy;
          if (
            typeof accuracy === "number" &&
            (typeof prevAccuracy !== "number" || accuracy > prevAccuracy)
          ) {
            uniqueSources[existingIdx] = { ...uniqueSources[existingIdx], accuracy };
          }
          continue;
        }
        seenIndex.set(dedupeKey, uniqueSources.length);
        uniqueSources.push({
          id: `${dedupeKey}::${uniqueSources.length + 1}`,
          index: uniqueSources.length + 1,
          fileName: c.source,
          page,
          highlightedSnippet: snippet,
          accuracy,
        });
      }
    }

    return uniqueSources;
  }, [activeConversation]);

  /**
   * Synchronizes conversations, documents, memory rules, and feedback from the
   * NestJS SQLite/LanceDB backend on initial mount when reachable.
   */
  useEffect(() => {
    let cancelled = false;

    const syncBackendIfAvailable = async () => {
      const isAvailable = await apiService.isBackendAvailable();
      if (!isAvailable || cancelled) return;

      try {
        const [backendConvs, backendDocs, backendRules, backendFeedback] = await Promise.all([
          apiService.getConversations(),
          apiService.getDocuments(),
          apiService.getMemoryRules(),
          apiService.getFeedbackLogs(),
        ]);
        if (cancelled) return;

        if (backendConvs.length > 0) {
          setConversations(backendConvs);
          storageService.saveConversations(backendConvs);
          if (!backendConvs.some((c) => c.id === activeConversationId)) {
            setActiveConversationId(backendConvs[0].id);
            storageService.setActiveConversationId(backendConvs[0].id);
          }
        } else {
          const initConv = await apiService.createConversation({
            title: "New chat",
            model: settings.defaultModel || "qwen2.5-coder:7b",
            category: "Today",
          });
          if (cancelled) return;
          setConversations([initConv]);
          setActiveConversationId(initConv.id);
          storageService.saveConversations([initConv]);
          storageService.setActiveConversationId(initConv.id);
        }

        if (backendDocs.length > 0) setDocuments(backendDocs);
        if (backendRules.length > 0) setMemoryRules(backendRules);
        if (backendFeedback.length > 0) setFeedbackLogs(backendFeedback);
      } catch {
        // Fall back silently to localStorage state when backend is offline
      }
    };

    void syncBackendIfAvailable();
    return () => {
      cancelled = true;
    };
    // Run once on startup
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectSession = useCallback((id: string) => {
    setActiveConversationId(id);
    storageService.setActiveConversationId(id);
  }, []);

  const createNewChat = useCallback(async () => {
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

    setConversations((prev) => {
      const next = [newConv, ...prev];
      storageService.saveConversations(next);
      return next;
    });
    setActiveConversationId(newId);
    storageService.setActiveConversationId(newId);

    try {
      await apiService.createConversation({
        id: newId,
        title: "New chat",
        model,
        category: "Today",
      });
    } catch {
      // Offline fallback: conversation already persisted in localStorage
    }
  }, [activeConversation?.model, settings.defaultModel]);

  const updateConversationModel = useCallback(
    async (modelId: string) => {
      if (!activeConversation) return;
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === activeConversation.id ? { ...c, model: modelId } : c,
        );
        storageService.saveConversations(next);
        return next;
      });
      try {
        await apiService.updateConversation(activeConversation.id, { model: modelId });
        showToast("info", `Switched to ${modelId} (previous models unloaded from GPU)`);
      } catch {
        // Offline fallback
      }
    },
    [activeConversation, showToast],
  );

  const renameConversation = useCallback(
    async (id: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      setConversations((prev) => {
        const next = prev.map((c) => (c.id === id ? { ...c, title: trimmed } : c));
        storageService.saveConversations(next);
        return next;
      });
      try {
        await apiService.updateConversation(id, { title: trimmed });
      } catch {
        // Offline fallback
      }
    },
    [],
  );

  const deleteConversation = useCallback(
    async (id: string) => {
      const remaining = conversations.filter((c) => c.id !== id);
      if (remaining.length === 0) {
        const fallbackModel = activeConversation?.model || settings.defaultModel || "qwen2.5-coder:7b";
        const newConv: Conversation = {
          id: `conv-${Date.now()}`,
          title: "New chat",
          category: "Today",
          model: fallbackModel,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          messages: [],
        };
        setConversations([newConv]);
        storageService.saveConversations([newConv]);
        setActiveConversationId(newConv.id);
        storageService.setActiveConversationId(newConv.id);
        try {
          await apiService.deleteConversation(id);
          await apiService.createConversation({
            id: newConv.id,
            title: newConv.title,
            model: newConv.model,
            category: newConv.category,
          });
        } catch {
          // Offline fallback
        }
        return;
      }

      setConversations(remaining);
      storageService.saveConversations(remaining);
      if (activeConversationId === id) {
        setActiveConversationId(remaining[0].id);
        storageService.setActiveConversationId(remaining[0].id);
      }
      try {
        await apiService.deleteConversation(id);
      } catch {
        // Offline fallback
      }
    },
    [conversations, activeConversationId, activeConversation?.model, settings.defaultModel],
  );

  const ensureValidModel = useCallback(
    (fallbackModelId: string) => {
      if (!activeConversation) return;
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === activeConversation.id ? { ...c, model: fallbackModelId } : c,
        );
        storageService.saveConversations(next);
        return next;
      });
    },
    [activeConversation],
  );

  const toggleRagEnabled = useCallback(() => {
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
  }, [settings, showToast]);

  const toggleMemoryEnabled = useCallback(
    (enabled: boolean) => {
      const updated = { ...settings, memoryEnabled: enabled };
      setSettings(updated);
      storageService.saveSettings(updated);
    },
    [settings],
  );

  const submitFeedback = useCallback(
    (messageId: string, ratingType: "good" | "needs_work", correctedAnswer?: string) => {
      if (!activeConversation) return;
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

      setConversations((prev) => {
        const nextConvs = prev.map((c) => {
          if (c.id !== activeConversation.id) return c;
          const nextMsgs = c.messages.map((m) =>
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
          return { ...c, messages: nextMsgs };
        });
        storageService.saveConversations(nextConvs);
        return nextConvs;
      });

      showToast("success", "Feedback saved", "Undo", () => {
        setFeedbackLogs((prev) => {
          const reverted = prev.filter((f) => f.messageId !== messageId);
          localStorage.setItem("myai_feedback_logs_v1", JSON.stringify(reverted));
          return reverted;
        });
        showToast("info", "Feedback reverted");
      });
    },
    [activeConversation, settings.defaultModel, settings.systemPrompt, showToast],
  );

  return {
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
  };
}
