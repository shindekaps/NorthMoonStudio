# Frontend Code Map (`AiStudio/`)

> **Runtime:** React 19 + TypeScript + Vite 8 (dev port `5173`, Nginx in Docker).  
> **Styling:** Design tokens in `src/styles/tokens.css` and `src/styles/base.css` with light/dark `data-theme` support.

---

## 1. Application, Pages, Hooks & Components Architecture

```mermaid
flowchart TB
    Main["src/main.tsx"] --> App["App (src/App.tsx)\nRoot Shell & Tab Routing"]

    subgraph Hooks["Custom Hooks (src/hooks/)"]
        UseAppData["useAppData"]
        UseChatStream["useChatStream"]
        UseModels["useModels"]
        UseTheme["useTheme"]
        UseToast["useToast"]
        UseAutoScroll["useAutoScroll"]
        UseKeyboard["useKeyboardShortcuts"]
    end

    App --> Hooks

    subgraph Pages["Pages (src/pages/)"]
        DocumentsPage["DocumentsPage\n(Upload, Index, Search)"]
        MemoryPage["MemoryPage\n(Memory Rules CRUD)"]
        FeedbackReviewPage["FeedbackReviewPage\n(Approve, Export Training Data)"]
        SettingsPage["SettingsPage\n(Ollama URL, Model, Temp, RAG)"]
        DesignSystemPage["DesignSystemPage\n(UI Component Showcase)"]
    end

    App -->|"tab: documents"| DocumentsPage
    App -->|"tab: memory"| MemoryPage
    App -->|"tab: feedback"| FeedbackReviewPage
    App -->|"tab: settings"| SettingsPage
    App -->|"tab: design"| DesignSystemPage

    subgraph LayoutAndChat["Chat & Layout Components (src/components/)"]
        Topbar["Topbar"]
        ChatWorkbench["ChatWorkbench"]
        Sidebar["Sidebar"]
        ChatMessageList["ChatMessageList"]
        EmptyChatState["EmptyChatState"]
        MarkdownContent["MarkdownContent"]
        ModelSelector["ModelSelector"]
        UserMessage["UserMessage"]
        AssistantMessage["AssistantMessage"]
        CodeBlock["CodeBlock"]
        ToolCallCard["ToolCallCard"]
        Composer["Composer"]
        SourcesPanel["SourcesPanel"]
        FileCard["FileCard"]
        SidePanel["SidePanel"]
        ApprovalDialog["ApprovalDialog"]
        Toast["Toast"]
    end

    subgraph Primitives["Shared UI Primitives (src/components/)"]
        Button["Button"]
        TextInput["TextInput"]
        StatusBadge["StatusBadge"]
        DropZone["DropZone"]
        CitationChip["CitationChip / HighlightedPassage"]
    end

    App --> Topbar
    App --> ChatWorkbench
    App --> ApprovalDialog
    App --> Toast

    Topbar --> ModelSelector
    Topbar --> Button
    ChatWorkbench --> Sidebar
    ChatWorkbench --> ChatMessageList
    ChatWorkbench --> Composer
    ChatWorkbench --> SourcesPanel
    ChatWorkbench --> SidePanel
    ChatMessageList --> EmptyChatState
    ChatMessageList --> UserMessage
    ChatMessageList --> AssistantMessage
    ChatMessageList --> FileCard
    ChatMessageList --> ToolCallCard
    ChatMessageList --> MarkdownContent
    MarkdownContent --> CodeBlock

    Sidebar --> Button
    ModelSelector --> StatusBadge
    SourcesPanel --> CitationChip
    ApprovalDialog --> Button

    DocumentsPage --> DropZone
    DocumentsPage --> StatusBadge
    DocumentsPage --> Button
    DocumentsPage --> TextInput

    MemoryPage --> Button
    MemoryPage --> TextInput
    FeedbackReviewPage --> Button
    SettingsPage --> Button
    SettingsPage --> TextInput
    DesignSystemPage --> Primitives
```

---

## 2. Services & Data Flow

```mermaid
flowchart LR
    Hooks["Hooks & Pages"] --> ApiService["apiService\n(src/services/api.ts)"]
    Hooks --> OllamaService["ollamaService\n(src/services/ollama.ts)"]
    Hooks --> RagService["ragService\n(src/services/rag.ts)"]
    Hooks --> ToolsService["toolsService\n(src/services/tools.ts)"]
    Hooks --> StorageService["storageService\n(src/services/storage.ts)"]

    ApiService -->|"/api/* (REST & SSE)"| Backend(("NestJS Backend\n:3001"))
    OllamaService -->|"/ollama/* (Direct Fallback)"| Ollama(("Ollama Server\n:11434"))
    RagService -->|"pdfjs-dist\n(Client-side Fallback)"| BrowserStorage[("Browser\nlocalStorage")]
    StorageService --> BrowserStorage
```

---

## 3. Domain Types (`src/types/`)

- `types/chat.types.ts` — `Citation`, `SourceItem`, `ToolCall`, `FeedbackData`, `ChatAttachment`, `GeneratedAttachment`, `Message`, `Conversation`
- `types/knowledge.types.ts` — `DocumentChunk`, `DocumentItem`, `MemoryRule`
- `types/feedback.types.ts` — `FeedbackLogItem`
- `types/settings.types.ts` — `AppTab`, `ThemeMode`, `ToastNotification`, `AppSettings`
- `types/index.ts` — barrel re-exporting all domain type modules

---

## 4. Source File Inventory (`AiStudio/src/`)

| Category | Files |
| :--- | :--- |
| **Entry & Root** | `main.tsx`, `App.tsx`, `App.css`, `index.css` |
| **Types** | `types/index.ts`, `types/chat.types.ts`, `types/knowledge.types.ts`, `types/feedback.types.ts`, `types/settings.types.ts` |
| **Hooks** | `hooks/index.ts`, `hooks/useAppData.ts`, `hooks/useAutoScroll.ts`, `hooks/useChatStream.ts`, `hooks/useKeyboardShortcuts.ts`, `hooks/useModels.ts`, `hooks/useTheme.ts`, `hooks/useToast.ts` |
| **Styles** | `styles/tokens.css`, `styles/base.css` |
| **Services** | `services/api.ts`, `services/ollama.ts`, `services/rag.ts`, `services/storage.ts`, `services/tools.ts` |
| **Utils** | `utils/download.ts` |
| **Pages** | `pages/DocumentsPage.tsx`, `pages/MemoryPage.tsx`, `pages/FeedbackReviewPage.tsx`, `pages/SettingsPage.tsx`, `pages/DesignSystemPage.tsx` (each with matching `.css`) |
| **Components** | `components/index.ts` barrel exporting: `ApprovalDialog`, `AssistantMessage`, `button/Button`, `ChatMessageList`, `ChatWorkbench`, `CitationChip`, `CodeBlock`, `Composer`, `DropZone`, `EmptyChatState`, `FileCard`, `MarkdownContent`, `ModelSelector`, `SidePanel`, `Sidebar`, `SourcesPanel`, `StatusBadge`, `TextInput`, `Toast`, `ToolCallCard`, `Topbar`, `UserMessage` |
| **Infra** | `vite.config.ts`, `nginx.conf`, `Dockerfile` |
