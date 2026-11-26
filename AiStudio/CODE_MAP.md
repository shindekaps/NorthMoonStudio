# Frontend Code Map (`AiStudio/`)

> **Runtime:** React 19 + TypeScript + Vite 8 (dev port `5173`, Nginx in Docker).  
> **Styling:** Design tokens in `src/styles/tokens.css` and `src/styles/base.css` with light/dark `data-theme` support.

---

## 1. Application, Pages & Components Architecture

```mermaid
flowchart TB
    Main["src/main.tsx"] --> App["App (src/App.tsx)\nNavigation, Chat State, Theme, Streaming"]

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
        Sidebar["Sidebar"]
        ModelSelector["ModelSelector"]
        UserMessage["UserMessage"]
        AssistantMessage["AssistantMessage"]
        CodeBlock["CodeBlock"]
        ToolCallCard["ToolCallCard"]
        Composer["Composer"]
        SourcesPanel["SourcesPanel"]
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

    App --> LayoutAndChat
    App --> Button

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
    App["App.tsx & Pages"] --> ApiService["apiService\n(src/services/api.ts)"]
    App --> OllamaService["ollamaService\n(src/services/ollama.ts)"]
    App --> RagService["ragService\n(src/services/rag.ts)"]
    App --> ToolsService["toolsService\n(src/services/tools.ts)"]
    App --> StorageService["storageService\n(src/services/storage.ts)"]

    ApiService -->|"/api/* (REST & SSE)"| Backend(("NestJS Backend\n:3001"))
    OllamaService -->|"/ollama/* (Direct Fallback)"| Ollama(("Ollama Server\n:11434"))
    RagService -->|"pdfjs-dist\n(Client-side Fallback)"| BrowserStorage[("Browser\nlocalStorage")]
    StorageService --> BrowserStorage
```

---

## 3. Domain Types (`src/types/index.ts`)

- `Conversation` — chat thread metadata (`id`, `title`, `category`, `model`, `messages[]`)
- `Message` — `user | assistant | system` message with optional `citations[]`, `toolCalls[]`, `feedback`
- `Citation` — `{ index, source, page?, excerpt? }`
- `ToolCall` — `{ id, toolName, status, args?, result?, requiresApproval? }`
- `DocumentItem` / `DocumentChunk` — indexed document metadata and text chunks
- `MemoryRule` — `{ id, rule, createdAt, enabled }`
- `FeedbackLogItem` — rating, corrected answer, `approvedForTraining`, `containsSensitive`
- `AppSettings` — `ollamaUrl`, `defaultModel`, `temperature`, `contextLength`, `theme`, `memoryEnabled`, `ragEnabled`, `systemPrompt`

---

## 4. Source File Inventory (`AiStudio/src/`)

| Category | Files |
| :--- | :--- |
| **Entry & Root** | `main.tsx`, `App.tsx`, `App.css`, `index.css` |
| **Types** | `types/index.ts` |
| **Styles** | `styles/tokens.css`, `styles/base.css` |
| **Services** | `services/api.ts`, `services/ollama.ts`, `services/rag.ts`, `services/storage.ts`, `services/tools.ts` |
| **Pages** | `pages/DocumentsPage.tsx`, `pages/MemoryPage.tsx`, `pages/FeedbackReviewPage.tsx`, `pages/SettingsPage.tsx`, `pages/DesignSystemPage.tsx` (each with matching `.css`) |
| **Components** | `components/index.ts` barrel exporting: `ApprovalDialog`, `AssistantMessage`, `button/Button`, `CitationChip`, `CodeBlock`, `Composer`, `DropZone`, `ModelSelector`, `Sidebar`, `SourcesPanel`, `StatusBadge`, `TextInput`, `Toast`, `ToolCallCard`, `UserMessage` |
| **Infra** | `vite.config.ts`, `nginx.conf`, `Dockerfile` |
