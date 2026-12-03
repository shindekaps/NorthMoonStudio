# Backend Code Map (`backend/`)

> **Runtime:** NestJS 12 (Express) on port `3001` (`src/main.ts`), ESM TypeScript, Vitest for tests.  
> **External Integrations:** Local SQLite (`data/myai.db`), embedded LanceDB (`data/lancedb`), Ollama (`OLLAMA_URL`, default `http://host.docker.internal:11434`), Python OCR Server (`PYTHON_AI_URL`, default `http://127.0.0.1:7860` / `http://host.docker.internal:7860` for PyMuPDF/RapidOCR), sandboxed `notes/` directory.

---

## 1. Module & Service Dependency Graph

```mermaid
flowchart TB
    Main["src/main.ts\n(NestFactory, CORS, PORT=3001)"] --> AppModule["AppModule\n(src/app.module.ts)"]

    subgraph GlobalModules["Global Modules (@Global)"]
        DatabaseModule["DatabaseModule\n(src/database/database.module.ts)"] --> DatabaseService["DatabaseService\n(better-sqlite3 WAL)"]
        OllamaModule["OllamaModule\n(src/ollama/ollama.module.ts)"] --> OllamaService["OllamaService\n(Facade + GpuSchedulerService)"]
        OllamaService --> GpuSchedulerService["GpuSchedulerService\n(1 GPU model at a time)"]
    end

    AppModule --> DatabaseModule
    AppModule --> OllamaModule
    AppModule --> ChatModule["ChatModule\n(src/chat/chat.module.ts)"]
    AppModule --> DocumentsModule["DocumentsModule\n(src/documents/documents.module.ts)"]
    AppModule --> MemoryModule["MemoryModule\n(src/memory/memory.module.ts)"]
    AppModule --> FeedbackModule["FeedbackModule\n(src/feedback/feedback.module.ts)"]
    AppModule --> ToolsModule["ToolsModule\n(src/tools/tools.module.ts)"]
    AppModule --> PdfGenerationModule["PdfGenerationModule\n(src/pdf-generation/pdf-generation.module.ts)"]
    AppModule --> SkillsModule["SkillsModule\n(src/skills/skills.module.ts)"]

    subgraph Chat["Chat Domain"]
        ChatController["ChatController\n(/api)"] --> ChatService["ChatService"]
        ChatController --> OllamaService
    end

    subgraph Documents["Documents & RAG Domain"]
        DocumentsController["DocumentsController\n(/api/documents)"] --> DocumentsService["DocumentsService\n(pdf-parse + chunking)"]
        DocumentsService --> VectorStoreService["VectorStoreService\n(@lancedb/lancedb)"]
        DocumentsService --> OllamaService
        DocumentsService --> DatabaseService
    end

    subgraph Memory["Memory Domain"]
        MemoryController["MemoryController\n(/api/memory)"] --> MemoryService["MemoryService"]
        MemoryService --> DatabaseService
    end

    subgraph Feedback["Feedback Domain"]
        FeedbackController["FeedbackController\n(/api/feedback)"] --> FeedbackService["FeedbackService"]
        FeedbackService --> DatabaseService
    end

    subgraph Tools["Tools Domain"]
        ToolsController["ToolsController\n(/api/tools)"] --> ToolsService["ToolsService"]
        ToolsService --> DocumentsService
    end

    ChatModule --> ChatController
    ChatService --> DatabaseService
    ChatService --> OllamaService
    ChatService --> DocumentsService
    ChatService --> MemoryService
    ChatService --> ToolsService

    DocumentsModule --> DocumentsController
    MemoryModule --> MemoryController
    FeedbackModule --> FeedbackController
    ToolsModule --> ToolsController

    subgraph Storage["Persistence & External Services"]
        SQLite[("SQLite\ndata/myai.db")]
        LanceDB[("LanceDB\ndata/lancedb")]
        OllamaAPI(("Ollama Server\nOLLAMA_URL"))
        NotesFS[("Filesystem\nnotes/")]
    end

    DatabaseService --> SQLite
    VectorStoreService --> LanceDB
    OllamaService --> OllamaAPI
    ToolsService --> NotesFS
```

---

## 2. Chat Streaming & RAG/Tool Flow

```mermaid
sequenceDiagram
    participant Client as Frontend / Client
    participant CC as ChatController
    participant CS as ChatService
    participant DS as DocumentsService
    participant MS as MemoryService
    participant OS as OllamaService
    participant TS as ToolsService
    participant DB as DatabaseService

    Client->>CC: POST /api/chat/stream
    CC->>CS: streamChat(dto, res)
    CS->>DB: Save user message & load history
    opt ragEnabled and KB non-empty
        opt priorHistory exists
            CS->>OS: Rewrite follow-up into standalone query
        end
        CS->>DS: probeKnowledgeBase(query) [CPU bge-m3 + Score Gate]
        DS->>OS: Embed query on CPU (num_gpu=0)
        DS->>DB: Vector search via LanceDB
        alt Borderline score
            DS->>OS: Judge with KB manifest (rag vs direct)
        end
        DS-->>CS: Citations (if rag) or empty (if direct)
    end
    CS->>MS: Load enabled memory rules
    CS->>OS: Stream chat completion
    loop SSE Tokens / Tool Calls
        OS-->>CS: Token chunk or tool call
        opt Tool Call
            CS->>TS: execute(toolName, args)
            TS-->>CS: Tool result
            CS-->>Client: SSE tool_call event
        end
        CS-->>Client: SSE chunk / citations event
    end
    CS->>DB: Persist assistant message
    CS-->>Client: SSE done event
```

---

## 3. Controllers & API Endpoints

| Module | Controller | Base Route | Endpoints | Service(s) |
| :--- | :--- | :--- | :--- | :--- |
| `AppModule` | `AppController` | `/` | `GET /` (sample/health) | `AppService` |
| `ChatModule` | `ChatController` | `/api` | `GET /models`, `GET /conversations`, `POST /conversations`, `GET /conversations/:id`, `PATCH /conversations/:id`, `DELETE /conversations/:id`, `POST /chat/stream` | `ChatService`, `OllamaService` |
| `DocumentsModule` | `DocumentsController`, `ArtifactsController` | `/api/documents`, `/api/artifacts` | `GET /`, `GET /stats`, `GET /:id/file`, `POST /text`, `POST /upload`, `DELETE /:id`, `POST /search`, `GET /:id/preview`, `GET /:id/code`, `GET /:id/download`, `GET /:id/versions`, `POST /:id/restore/:version`, `POST /:id/open` | `DocumentsService`, `VectorStoreService`, `ArtifactsService` |
| `MemoryModule` | `MemoryController` | `/api/memory` | `GET /`, `POST /`, `PATCH /:id/toggle`, `DELETE /:id`, `GET /preferences`, `POST /preferences` | `MemoryService` |
| `FeedbackModule` | `FeedbackController` | `/api/feedback` | `GET /`, `GET /weak-skills`, `POST /`, `PATCH /:id/approve`, `PATCH /:id/sensitive`, `GET /export` | `FeedbackService` |
| `ToolsModule` | `ToolsController` | `/api/tools` | `POST /execute` (`calculator`, `document_search`, `write_file`, `generate_pdf`, `write_code`, `generate_image`), `GET /image/:filename` | `ToolsService`, `ImageGenerationService` |
| `PdfGenerationModule` | `PdfGenerationController` | `/api/pdf` | `POST /generate`, `GET /file/:filename` | `PdfGenerationService` |
| `SkillsModule` | `SkillsAdminController`, `SkillsFilesController` | `/api/admin/skills`, `/api/files` | `POST /`, `GET /`, `GET /:id`, `DELETE /:id`, `POST /resync`, `GET /:id` (file download) | `SkillSyncService`, `SkillVectorService`, `SkillRouterService`, `OutputHandlerRegistry` |

---

## 4. Storage & File Inventory

### SQLite (`data/myai.db`, WAL mode)
- `conversations` — conversation metadata (`id`, `title`, `category`, `model`, `active_artifact_id`, `created_at`, `updated_at`)
- `messages` — chat messages (`id`, `conversation_id`, `role`, `content`, `timestamp`, `attachments`, `citations`, `tool_calls`, `feedback`)
- `documents` — uploaded/indexed document metadata & KB manifest cards (`id`, `name`, `size`, `upload_date`, `status`, `pages`, `summary`, `topics`, `file_path`)
- `memory_rules` — persistent user memory rules (`id`, `rule`, `created_at`, `enabled`)
- `ui_preferences` — remembered UI navigation style & palette preferences (`key`, `value`, `updated_at`)
- `feedback` — message ratings, fine-tuning review flags, `skill_id`, and `injected_chunks`
- `pipeline_runs` — multi-step pipeline telemetry (`id`, `conversation_id`, `skill_id`, `document_type`, `plan_json`, `units_json`, `status`, `retries`, `prompt_tokens`, `output_tokens`, `duration_ms`, `created_at`)
- `artifacts` — generated artifact files & preview metadata (`id`, `conversation_id`, `message_id`, `kind`, `name`, `title`, `path`, `mime`, `size`, `status`, `current_version`, `opened_at`, `created_at`)
- `artifact_versions` — versioned structured `source_json` snapshots (`id`, `artifact_id`, `version`, `parent_version`, `source_json`, `rendered_path`, `change_summary`, `created_at`)

### LanceDB (`data/lancedb`)
- `document_chunks` — CPU-embedded vector chunks (`bge-m3` 1024-dim / configurable `EMBED_MODEL`; `id`, `documentId`, `documentName`, `page`, `text`, `vector`)
- `skills` — CPU-embedded skill `description` and `examples` index (`skill_id`, `hash`, `name`, `description`, `output_type`, `post_action`, `template`, `model`, `multi_step`, `enabled`, `version`, `source`, `embed_model`, `vector`)
- `skill_sections` — section-level `##` skill chunks (`id`, `skill_id`, `section_title`, `content`, `enabled`, `embed_model`, `vector`) for filtered retrieval with a 1,500-token injection cap

### Source Files (`backend/src/`)
- Entry & Root: `main.ts`, `app.module.ts`, `app.controller.ts`, `app.service.ts`
- Chat: `chat/chat.module.ts`, `chat/chat.controller.ts`, `chat/chat.service.ts` (`prompts/base.system.md`, revise-vs-new + image-edit routing, document-intent output routing, `PipelineRunnerService` execution & incremental revisions, follow-up conversion, HTML/doc/image artifact versioning), `chat/image-edit.ts`, `chat/conversations.service.ts`, `chat/attachment-extractor.service.ts`, `chat/chat.types.ts` (`StoredAttachmentMeta` + `GeneratedAttachmentDto`)
- Database: `database/database.module.ts`, `database/database.service.ts`, `database/database.schema.ts`
- Documents: `documents/documents.module.ts`, `documents/documents.controller.ts`, `documents/documents.service.ts`, `documents/artifacts.controller.ts`, `documents/artifacts.service.ts` (CSP HTML preview + download + open tracking), `documents/pdf-extractor.service.ts`, `documents/vector-store.service.ts`, `documents/documents.types.ts`
- Feedback: `feedback/feedback.module.ts`, `feedback/feedback.controller.ts`, `feedback/feedback.service.ts`
- Memory: `memory/memory.module.ts`, `memory/memory.controller.ts`, `memory/memory.service.ts`
- Ollama: `ollama/ollama.module.ts`, `ollama/ollama.service.ts` (facade with `completeDetailed`, `complete`, `streamChat`, `critiqueScreenshot`), `ollama/ollama-models.service.ts`, `ollama/ollama-embeddings.service.ts`, `ollama/ollama-vision.service.ts` (OCR + JSON `critiqueScreenshot`), `ollama/ollama-chat.service.ts`, `ollama/gpu-scheduler.service.ts` (queue wait-time & depth telemetry), `ollama/model-roles.config.ts` (`MODEL_ROLES` + `ROLE_OPTIONS`), `ollama/ollama.types.ts`
- Tools: `tools/tools.module.ts`, `tools/tools.controller.ts`, `tools/tools.service.ts`, `tools/image-generation.service.ts`, `tools/image-generation.service.ts`
- PDF Generation: `pdf-generation/pdf-generation.module.ts`, `pdf-generation/pdf-generation.controller.ts`, `pdf-generation/pdf-generation.service.ts`, `pdf-generation/pdf-generation.types.ts`, `pdf-generation/pdf-generation.service.spec.ts`
- Skills: `skills/skills.module.ts`, `skills/skills.types.ts`, `skills/skill.schema.ts`, `skills/skill.parser.ts`, `skills/output-routing.ts` (`wantsDocument`, `isFollowUpDocumentConversion`, `detectHtmlArtifact`), `skills/design-spec/*` (WCAG `contrast`, `deriveColorSystem`, `renderWireframe`), `skills/pipeline/*` (`SkillLoaderService`, `PipelineRunnerService` + optional Vision QA, `ui-prototype-shell.ts`, `benchmark-prompts.ts`), `skills/skill-vector.service.ts` (+ section-level `searchSections`), `skills/skill-sync.service.ts`, `skills/skill-router.service.ts` (3-skill direct routing + hard overrides + code intent + `resolveDocumentIntent`), `skills/skills-admin.controller.ts`, `skills/handlers/*` (`OutputHandlerRegistry.saveHtmlArtifact`, `?inline=1` CSP HTML preview, themed `templates/document.html` + `themes.json`); consolidated skill files in `backend/skills/{document,ui_prototype,image_generation}/` and `backend/prompts/base.system.md`
- Tests: `src/app.controller.spec.ts`, `test/app.e2e-spec.ts`
