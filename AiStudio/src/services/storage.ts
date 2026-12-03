import {
  isGeneratedAttachment,
  type Conversation,
  type DocumentItem,
  type MemoryRule,
  type FeedbackLogItem,
  type AppSettings,
} from "../types";

const CONVERSATIONS_KEY = "myai_conversations_v1";
const ACTIVE_CONV_KEY = "myai_active_conv_id";
const DOCUMENTS_KEY = "myai_documents_v1";
const MEMORY_KEY = "myai_memory_rules_v1";
const FEEDBACK_KEY = "myai_feedback_logs_v1";
const SETTINGS_KEY = "myai_settings_v1";

export const DEFAULT_SETTINGS: AppSettings = {
  ollamaUrl: "http://127.0.0.1:11434",
  defaultModel: "qwen2.5-coder:7b",
  temperature: 0.7,
  contextLength: 4096,
  theme: "light",
  memoryEnabled: true,
  ragEnabled: true,
  systemPrompt:
    "You are NorthMoon Studio, a private, helpful engineering assistant running locally on the user's PC. Ground answers in provided context and verify all citations.",
};

const INITIAL_CONVERSATIONS: Conversation[] = [
  {
    id: "conv-1",
    title: "New chat",
    category: "Today",
    model: "qwen2.5-coder:7b",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messages: [],
  },
];

const INITIAL_MEMORY: MemoryRule[] = [
  {
    id: "mem-1",
    rule: "Use TypeScript with strict type annotations",
    createdAt: new Date().toISOString(),
    enabled: true,
  },
  {
    id: "mem-2",
    rule: "Prefer functional components and clean modular code",
    createdAt: new Date().toISOString(),
    enabled: true,
  },
];

const INITIAL_DOCS: DocumentItem[] = [];

export const storageService = {
  getConversations(): Conversation[] {
    try {
      const data = localStorage.getItem(CONVERSATIONS_KEY);
      return data ? JSON.parse(data) : INITIAL_CONVERSATIONS;
    } catch {
      return INITIAL_CONVERSATIONS;
    }
  },

  saveConversations(conversations: Conversation[]) {
    const sanitize = (convs: Conversation[], keepPreviews: boolean) =>
      convs.map((conv) => ({
        ...conv,
        messages: conv.messages.map((msg) => {
          if (!msg.attachments || msg.attachments.length === 0) return msg;
          return {
            ...msg,
            attachments: msg.attachments.map((att) => {
              if (isGeneratedAttachment(att)) {
                return att;
              }
              const { previewUrl, ...rest } = att;
              return {
                ...rest,
                base64: "",
                ...(keepPreviews && previewUrl && previewUrl.length < 65_536 ? { previewUrl } : {}),
              };
            }),
          };
        }),
      }));

    try {
      localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(sanitize(conversations, true)));
    } catch {
      try {
        // Fallback: drop image preview data URLs and keep only the 20 most recent conversations
        localStorage.setItem(
          CONVERSATIONS_KEY,
          JSON.stringify(sanitize(conversations.slice(0, 20), false)),
        );
      } catch {
        // Ignore if localStorage is completely full or disabled; backend SQLite remains authoritative
      }
    }
  },

  getActiveConversationId(): string {
    return localStorage.getItem(ACTIVE_CONV_KEY) || "conv-1";
  },

  setActiveConversationId(id: string) {
    localStorage.setItem(ACTIVE_CONV_KEY, id);
  },

  getDocuments(): DocumentItem[] {
    try {
      const data = localStorage.getItem(DOCUMENTS_KEY);
      return data ? JSON.parse(data) : INITIAL_DOCS;
    } catch {
      return INITIAL_DOCS;
    }
  },

  saveDocuments(docs: DocumentItem[]) {
    localStorage.setItem(DOCUMENTS_KEY, JSON.stringify(docs));
  },

  getMemoryRules(): MemoryRule[] {
    try {
      const data = localStorage.getItem(MEMORY_KEY);
      return data ? JSON.parse(data) : INITIAL_MEMORY;
    } catch {
      return INITIAL_MEMORY;
    }
  },

  saveMemoryRules(rules: MemoryRule[]) {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(rules));
  },

  getFeedbackLogs(): FeedbackLogItem[] {
    try {
      const data = localStorage.getItem(FEEDBACK_KEY);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  },

  saveFeedbackLog(item: FeedbackLogItem) {
    const logs = this.getFeedbackLogs();
    const existingIdx = logs.findIndex((l) => l.messageId === item.messageId);
    if (existingIdx >= 0) {
      logs[existingIdx] = item;
    } else {
      logs.unshift(item);
    }
    localStorage.setItem(FEEDBACK_KEY, JSON.stringify(logs));
  },

  getSettings(): AppSettings {
    try {
      const data = localStorage.getItem(SETTINGS_KEY);
      return data ? { ...DEFAULT_SETTINGS, ...JSON.parse(data) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  },

  saveSettings(settings: AppSettings) {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  },
};
