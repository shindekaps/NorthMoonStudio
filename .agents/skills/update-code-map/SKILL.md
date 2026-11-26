---
name: update-code-map
description: >-
  Keeps backend/CODE_MAP.md and AiStudio/CODE_MAP.md synchronized with the codebase.
  Use this skill whenever code is added, modified, refactored, or removed in backend/ or AiStudio/.
---

# Update Code Map Diagrams

Whenever you add, modify, rename, or remove modules, controllers, routes, services, pages, components, types, or data stores in `backend/` or `AiStudio/`, update the corresponding `CODE_MAP.md` before finishing your task.

## Target Files

- Backend changes (`backend/src/**`): update `backend/CODE_MAP.md`
- Frontend changes (`AiStudio/src/**`): update `AiStudio/CODE_MAP.md`

## Steps

1. **Identify affected architecture elements** from your diff or edited files:
   - **Backend**: new or changed NestJS modules, `@Controller` routes, `@Injectable` services, constructor dependencies, SQLite tables, LanceDB collections, or tool definitions.
   - **Frontend**: new or changed pages in `AiStudio/src/pages/`, components in `AiStudio/src/components/`, services in `AiStudio/src/services/`, or core interfaces in `AiStudio/src/types/index.ts`.
2. **Read the relevant `CODE_MAP.md`** (`backend/CODE_MAP.md` and/or `AiStudio/CODE_MAP.md`).
3. **Update the Mermaid diagrams and inventory tables**:
   - Add new nodes and edges for new modules, controllers, services, pages, components, or data stores.
   - Remove or rename nodes/edges for deleted or renamed files and symbols.
   - Update endpoint tables, type summaries, and file inventory lists to match the current code.
4. **Keep Mermaid syntax valid**:
   - Use supported diagram types (`flowchart`, `sequenceDiagram`, etc.).
   - Always quote node labels containing parentheses, brackets, or special characters (e.g., `Node["Label (Detail)"]`).
   - Avoid raw HTML tags inside Mermaid labels.
5. **Verify**: Confirm every file path, route, and symbol name in the updated `CODE_MAP.md` exists in the codebase.
