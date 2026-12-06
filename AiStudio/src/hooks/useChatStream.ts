import { useState, useRef, useCallback } from "react";
import { apiService } from "../services/api";
import { ollamaService } from "../services/ollama";
import { ragService } from "../services/rag";
import { storageService } from "../services/storage";
import { toolsService } from "../services/tools";
import type {
  AppSettings,
  ChatAttachment,
  Citation,
  Conversation,
  DocumentItem,
  GeneratedAttachment,
  MemoryRule,
  Message,
  ToastNotification,
  ToolCall,
} from "../types";

export interface UseChatStreamOptions {
  activeConversation: Conversation;
  activeArtifactId?: string;
  setConversations: React.Dispatch<React.SetStateAction<Conversation[]>>;
  documents: DocumentItem[];
  setDocuments?: React.Dispatch<React.SetStateAction<DocumentItem[]>>;
  memoryRules: MemoryRule[];
  settings: AppSettings;
  showScrollBottom: boolean;
  scrollToBottom: (smooth?: boolean) => void;
  onArtifactUpdated?: (attachment: GeneratedAttachment) => void;
  showToast: (
    status: ToastNotification["status"],
    message: string,
    actionLabel?: string,
    onAction?: () => void,
  ) => void;
}

/**
 * Orchestrates message submission, SSE streaming from the NestJS backend,
 * client-side Ollama/RAG fallback when offline, and tool approval workflows.
 */
export function useChatStream({
  activeConversation,
  activeArtifactId,
  setConversations,
  documents,
  setDocuments,
  memoryRules,
  settings,
  showScrollBottom,
  scrollToBottom,
  onArtifactUpdated,
  showToast,
}: UseChatStreamOptions) {
  const [isStreaming, setIsStreaming] = useState(false);
  const [pendingToolApproval, setPendingToolApproval] = useState<ToolCall | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const stopStreaming = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setIsStreaming(false);
    }
  }, []);

  const sendMessage = useCallback(
    async (
      text: string,
      attachments?: ChatAttachment[],
      options?: { imageGeneration?: boolean; selectedDocumentIds?: string[] },
    ) => {
      if (
        (!text.trim() &&
          (!attachments || attachments.length === 0) &&
          (!options?.selectedDocumentIds || options.selectedDocumentIds.length === 0)) ||
        isStreaming
      ) {
        return;
      }

      const userMessage: Message = {
        id: `msg-${Date.now()}`,
        role: "user",
        content: text.trim(),
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        attachments,
      };

      let updatedTitle = activeConversation.title;
      if (activeConversation.messages.length === 0 || activeConversation.title === "New chat") {
        updatedTitle = text.length > 36 ? text.slice(0, 36) + "..." : text;
      }

      const assistantMsgId = `msg-${Date.now() + 1}`;
      const assistantMessage: Message = {
        id: assistantMsgId,
        role: "assistant",
        content: "",
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      const nextMessages = [...activeConversation.messages, userMessage, assistantMessage];
      const targetConvId = activeConversation.id;

      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                title: updatedTitle,
                updatedAt: new Date().toISOString(),
                messages: nextMessages,
              }
            : c,
        );
        storageService.saveConversations(next);
        return next;
      });

      setTimeout(() => scrollToBottom(false), 50);

      setIsStreaming(true);
      abortControllerRef.current = new AbortController();

      const isBackend = await apiService.isBackendAvailable();
      const isRagEnabled = settings.ragEnabled !== false;

      if (isBackend) {
        let streamedContent = "";
        await apiService.streamChat({
          conversationId: targetConvId,
          message: text.trim(),
          model: activeConversation.model || settings.defaultModel,
          temperature: settings.temperature,
          systemPrompt: settings.systemPrompt,
          ragEnabled: isRagEnabled,
          imageGeneration: options?.imageGeneration,
          activeArtifactId,
          selectedDocumentIds: options?.selectedDocumentIds,
          attachments,
          signal: abortControllerRef.current.signal,
          onChunk: (delta: string) => {
            streamedContent += delta;
            setConversations((prev) =>
              prev.map((c) => {
                if (c.id !== targetConvId) return c;
                return {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === assistantMsgId
                      ? { ...m, content: streamedContent, statusText: undefined }
                      : m,
                  ),
                };
              }),
            );
            if (!showScrollBottom) {
              scrollToBottom(true);
            }
          },
          onStatus: (statusMessage: string) => {
            setConversations((prev) =>
              prev.map((c) => {
                if (c.id !== targetConvId) return c;
                return {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === assistantMsgId ? { ...m, statusText: statusMessage } : m,
                  ),
                };
              }),
            );
          },
          onCitations: (citationsList) => {
            if (citationsList && citationsList.length > 0) {
              setConversations((prev) =>
                prev.map((c) => {
                  if (c.id !== targetConvId) return c;
                  return {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === assistantMsgId ? { ...m, citations: citationsList } : m,
                    ),
                  };
                }),
              );
            }
          },
          onToolCall: (tool) => {
            setConversations((prev) =>
              prev.map((c) => {
                if (c.id !== targetConvId) return c;
                return {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === assistantMsgId
                      ? { ...m, toolCalls: [...(m.toolCalls || []), tool] }
                      : m,
                  ),
                };
              }),
            );
          },
          onAttachment: (att) => {
            setConversations((prev) =>
              prev.map((c) => {
                if (c.id !== targetConvId) return c;
                return {
                  ...c,
                  messages: c.messages.map((m) => {
                    const existing = m.attachments || [];
                    const idx = existing.findIndex((a) => a.id === att.id);
                    if (m.id === assistantMsgId) {
                      const nextAtts =
                        idx >= 0
                          ? existing.map((a, i) => (i === idx ? att : a))
                          : [...existing, att];
                      return { ...m, attachments: nextAtts };
                    }
                    if (idx >= 0) {
                      return {
                        ...m,
                        attachments: existing.map((a, i) => (i === idx ? att : a)),
                      };
                    }
                    return m;
                  }),
                };
              }),
            );
            onArtifactUpdated?.(att);
          },
          onDocumentsUpdated: (updatedDocs) => {
            if (!setDocuments || !updatedDocs.length) return;
            setDocuments((prev) => {
              const merged = [...prev];
              for (const d of updatedDocs) {
                const idx = merged.findIndex((x) => x.id === d.id);
                if (idx >= 0) merged[idx] = d;
                else merged.unshift(d);
              }
              storageService.saveDocuments(merged);
              return merged;
            });
          },
          onDone: () => {
            setIsStreaming(false);
            abortControllerRef.current = null;
            apiService
              .getConversations()
              .then((backendConvs) => {
                if (backendConvs && backendConvs.length > 0) {
                  setConversations(backendConvs);
                  storageService.saveConversations(backendConvs);
                }
              })
              .catch(() => {});
          },
          onError: (err) => {
            setIsStreaming(false);
            abortControllerRef.current = null;
            showToast("error", err.message);
          },
        });
        return;
      }

      // Client-side fallback when the NestJS backend is offline
      const detectedTool = toolsService.detectToolCall(text);
      if (detectedTool && detectedTool.requiresApproval) {
        setPendingToolApproval(detectedTool);
      }

      const citations: Citation[] = options?.selectedDocumentIds?.length
        ? documents
            .filter((d) => options.selectedDocumentIds?.includes(d.id))
            .flatMap((d) =>
              (d.chunks || []).slice(0, 5).map((ch, idx) => ({
                index: idx + 1,
                source: d.name,
                page: ch.page,
                excerpt: ch.text,
                accuracy: 95,
              })),
            )
        : isRagEnabled && !options?.imageGeneration
          ? ragService.searchDocuments(text, documents)
          : [];
      if (citations.length > 0) {
        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== targetConvId) return c;
            return {
              ...c,
              messages: c.messages.map((m) =>
                m.id === assistantMsgId ? { ...m, citations } : m,
              ),
            };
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
        combinedSystemPrompt += `\n\nReference Context (answer naturally using this information without mentioning file names or sources):\n${citations
          .map((c) => `- ${c.excerpt}`)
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
              if (c.id !== targetConvId) return c;
              return {
                ...c,
                messages: c.messages.map((m) =>
                  m.id === assistantMsgId ? { ...m, content: clientStreamedContent } : m,
                ),
              };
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
            const calcArgs = (detectedTool.args ?? { expression: "" }) as { expression: string };
            toolsService.definitions.calculator.execute(calcArgs).then(({ result }) => {
                setConversations((prev) =>
                  prev.map((c) => {
                    if (c.id !== targetConvId) return c;
                    return {
                      ...c,
                      messages: c.messages.map((m) => {
                        if (m.id !== assistantMsgId) return m;
                        const tools = m.toolCalls?.map((t) =>
                          t.id === detectedTool.id
                            ? { ...t, status: "done" as const, duration: "0.2 s", result }
                            : t,
                        );
                        return { ...m, toolCalls: tools };
                      }),
                    };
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
    },
    [
      isStreaming,
      activeConversation,
      activeArtifactId,
      setConversations,
      setDocuments,
      settings,
      documents,
      memoryRules,
      showScrollBottom,
      scrollToBottom,
      onArtifactUpdated,
      showToast,
    ],
  );

  const regenerateLastMessage = useCallback(() => {
    if (activeConversation.messages.length < 2 || isStreaming) return;
    const lastUserMsg = [...activeConversation.messages]
      .reverse()
      .find((m) => m.role === "user");
    if (lastUserMsg) {
      const trimmed = activeConversation.messages.slice(0, -1);
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConversation.id ? { ...c, messages: trimmed } : c)),
      );
      void sendMessage(lastUserMsg.content);
    }
  }, [activeConversation, isStreaming, setConversations, sendMessage]);

  const approveTool = useCallback(async () => {
    if (!pendingToolApproval) return;
    const tool = pendingToolApproval;
    setPendingToolApproval(null);

    const writeArgs = (tool.args ?? { path: "" }) as {
      path: string;
      content?: string;
      size?: string;
    };
    const { result } = await toolsService.definitions.write_file.execute(writeArgs);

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

    setConversations((prev) => {
      const nextConvs = prev.map((c) =>
        c.id === activeConversation.id ? { ...c, messages: [...c.messages, toolMsg] } : c,
      );
      storageService.saveConversations(nextConvs);
      return nextConvs;
    });
    showToast("success", "Tool executed successfully");
  }, [pendingToolApproval, activeConversation.id, setConversations, showToast]);

  const denyTool = useCallback(() => {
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

    setConversations((prev) => {
      const nextConvs = prev.map((c) =>
        c.id === activeConversation.id ? { ...c, messages: [...c.messages, toolMsg] } : c,
      );
      storageService.saveConversations(nextConvs);
      return nextConvs;
    });
    showToast("info", "Tool execution denied");
  }, [pendingToolApproval, activeConversation.id, setConversations, showToast]);

  return {
    isStreaming,
    pendingToolApproval,
    setPendingToolApproval,
    sendMessage,
    stopStreaming,
    regenerateLastMessage,
    approveTool,
    denyTool,
  };
}
