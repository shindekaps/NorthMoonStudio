# NorthMoon AI Studio

A 100% local, privacy-first AI workspace combining a **React 19 + Vite** frontend (`AiStudio/`), a **NestJS** API server (`backend/`), **Ollama** for local LLM, vision, and embedding inference, and **ComfyUI** (**FLUX.1 schnell** for image generation + **FLUX.1 Kontext** for instruction-based image editing).

---

## Features

- **Streaming Chat & Tool Calling:** Real-time Server-Sent Events (`POST /api/chat/stream`) with inline Markdown, syntax-highlighted code blocks, tool execution cards, and an automatic direct-Ollama fallback when the backend is offline.
- **RAG Knowledge Base & Citations:** Upload PDFs or raw Markdown/text notes, index per-page chunks into **LanceDB** (`768`-dim `nomic-embed-text` embeddings), scope queries to specific documents, and inspect source snippets with page numbers and match accuracy percentages. PDFs attached directly in chat are automatically saved and indexed into the Knowledge Base for reuse across conversations.
- **Multi-Step Skill Pipelines:** Intent-routed `SKILL.md` workflows (`SkillRouterService` + `PipelineRunnerService`) that generate interactive HTML prototypes (with live preview, device-width toggles, and source inspection) as well as compiled **PDF**, **DOCX**, and **PPTX** documents.
- **Artifact Revisions & Version History:** Follow-up prompts incrementally update active HTML prototypes or generated documents while saving restoreable snapshots in SQLite (`artifacts` and `artifact_versions`).
- **Image Generation & Instruction Editing:** Routes image prompts cleanly between vision understanding/OCR (`OllamaVisionService`), **FLUX.1 schnell** text-to-image generation, and **FLUX.1 Kontext** instruction-based image editing (`ComfyUI`).
- **Single-GPU VRAM Scheduling:** `GpuSchedulerService` serializes heavy model execution (`INTERACTIVE`, `TOOL`, and `BACKGROUND` priority tiers) so large local models do not collide in VRAM.
- **Memory & Fine-Tuning Feedback:** Persist custom user instructions (`memory_rules`) and review/approve ratings for sensitive-filtered **JSONL** export.

---

## Architecture

```mermaid
flowchart LR
    UI["AiStudio Frontend\nReact 19 + Vite (:5173)"]
    API["NestJS Backend (:3001)\nChat, Documents, Skills, Tools, Memory, Feedback"]
    DB["SQLite (WAL) + LanceDB\nbackend/data/"]
    Ollama["Ollama (:11434)\nChat, Vision, Embeddings"]
    Comfy["ComfyUI (:8188)\nFLUX.1 schnell (Gen) / Kontext (Edit)"]

    UI -->|"HTTP + SSE (/api)"| API
    UI -.->|"Offline Fallback (/ollama)"| Ollama
    API --> DB
    API -->|"GpuSchedulerService"| Ollama
    API --> Comfy
```

For detailed module graphs, sequence flows, database schemas, and file inventories, see the codebase maps:
- **Backend Code Map:** [`backend/CODE_MAP.md`](backend/CODE_MAP.md)
- **Frontend Code Map:** [`AiStudio/CODE_MAP.md`](AiStudio/CODE_MAP.md)

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** (`AiStudio/`) | React 19, TypeScript, Vite 8, `react-markdown`, `remark-gfm`, `lucide-react` |
| **Backend** (`backend/`) | NestJS 12, TypeScript, `better-sqlite3` (WAL), `@lancedb/lancedb`, Vitest |
| **Document & Media** | `pdf-parse`, Puppeteer, `html-to-docx`, `pptxgenjs`, ComfyUI (FLUX) |
| **Local AI** | Ollama (`OLLAMA_FLASH_ATTENTION=1`, `OLLAMA_KV_CACHE_TYPE=q8_0`) |

---

## Repository Structure

```text
.
├── AiStudio/          # React + Vite web client (:5173)
│   ├── src/
│   │   ├── components/
│   │   ├── hooks/
│   │   ├── pages/
│   │   ├── services/
│   │   └── types/
│   └── CODE_MAP.md
├── backend/           # NestJS API server (:3001)
│   ├── src/
│   │   ├── chat/
│   │   ├── database/
│   │   ├── documents/
│   │   ├── feedback/
│   │   ├── image-generation/
│   │   ├── memory/
│   │   ├── ollama/
│   │   ├── pdf-generation/
│   │   ├── skills/
│   │   └── tools/
│   └── CODE_MAP.md
└── package.json       # Root orchestration scripts
```

---

## Getting Started

### Prerequisites

- **Node.js** & **npm**
- **Ollama** running locally on `127.0.0.1:11434` with your preferred chat, vision, and embedding (`nomic-embed-text`) models pulled
- **ComfyUI** *(optional, for image generation/editing)* on `127.0.0.1:8188`

### Installation

Install dependencies for both `backend/` and `AiStudio/` from the repository root:

```bash
npm run install:all
```

### Running in Development

| Command | What It Starts |
| :--- | :--- |
| `npm run dev:app` | NestJS backend (`:3001`) + Vite frontend (`:5173`) |
| `npm run dev` | Backend + Frontend + ComfyUI (`:8188`) |
| `npm run dev:all` | Ollama (`:11434`) + Backend + Frontend + ComfyUI |
| `npm run dev:backend` | Backend only (watch mode) |
| `npm run dev:frontend` | Frontend only (Vite dev server) |
| `npm run dev:ollama` | Ollama with Flash Attention & `q8_0` KV cache enabled |
| `npm run dev:comfyui` | ComfyUI server (`--listen 127.0.0.1 --port 8188`) |

### Build & Test

```bash
# Build both backend and frontend
npm run build

# Run backend unit tests (Vitest)
npm test
```

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3001` | NestJS HTTP server port |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | Local Ollama API base URL |
| `COMFYUI_URL` | `http://127.0.0.1:8188` | ComfyUI API base URL for FLUX workflows |
| `FLUX_CHECKPOINT` | `flux1-schnell-fp8.safetensors` | ComfyUI checkpoint used for text-to-image generation |
| `FLUX_KONTEXT_MODEL` | `flux1-dev-kontext_fp8_scaled.safetensors` | ComfyUI diffusion model (`models/diffusion_models/`) used for image editing |
| `FLUX_CLIP_L` | `clip_l.safetensors` | CLIP-L text encoder (`models/text_encoders/`) for Kontext edits |
| `FLUX_T5XXL` | `t5xxl_fp8_e4m3fn_scaled.safetensors` | T5-XXL text encoder (`models/text_encoders/`) for Kontext edits |
| `FLUX_VAE` | `ae.safetensors` | FLUX VAE (`models/vae/`) for Kontext edits |
| `SKILL_DUPLICATE_THRESHOLD` | `0.9` | Cosine similarity threshold for duplicate skill detection |
