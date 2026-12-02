# File-Based Skills System (`src/skills/`)

Skills are reusable prompts + output configurations stored on disk under `SKILLS_DIR` (`skills/<skill_id>/SKILL.md`).
The folder on disk is the **source of truth**; LanceDB (`data/lancedb`, table `skills`) is a rebuildable vector search index of each skill's `description` and `examples`.

## `SKILL.md` Format

```markdown
---
id: cbse_question_paper
name: CBSE Question Paper Generator
description: Generate structured CBSE-style exam question papers rendered as A4 PDF.
examples:
  - create a 30 marks CBSE question paper for Class 7 Science
output_type: html              # text | markdown | html | json | image_prompt
post_action: render_pdf        # none | render_pdf | render_docx | render_pptx | send_to_comfyui
template: exam                 # optional: plain | modern | exam (must exist in templates/)
model: qwen3:14b               # optional
multi_step: true               # optional (default: false)
version: 1
enabled: true
---
<system prompt body>
```

## Adding a New Skill

1. Create `backend/skills/<skill_id>/SKILL.md` (folder name must match `id`), **or** upload via `POST /api/admin/skills`.
2. `SkillSyncService` watches `SKILLS_DIR` with `chokidar` (1s debounce) and automatically re-indexes changed files into LanceDB.

## Adding a New Output Handler

1. Implement `SkillOutputHandler` (`name` + `handle(content, skill, ctx)`) under `src/skills/handlers/`.
2. Add the new handler to `SkillsModule` providers and inject/register it in `OutputHandlerRegistry`.

## Admin & Download Endpoints

- `POST /api/admin/skills` (multipart `file`, `.md` ≤ 100 KB, `?force=true`, `?overwrite=true`)
- `GET /api/admin/skills`
- `GET /api/admin/skills/:id`
- `DELETE /api/admin/skills/:id`
- `POST /api/admin/skills/resync`
- `GET /api/files/:id`
