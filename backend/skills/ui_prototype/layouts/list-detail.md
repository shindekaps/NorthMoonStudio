---
id: layout.list-detail
tags: [list, detail, inbox, master-detail]
applies_to: [list-detail]
---
## Structure
- Header row: screen title + search `.input` with `data-filter=".list-item"` + primary `.btn .btn-primary`.
- Main `.grid-2`: left column `.card` list of 5–8 selectable items (`data-tab` triggers); right column detail `.card` panel with `.tab-panel` content, metadata `.badge`, and action `.btn` controls.
## Must include
- At least two switchable `.tab-panel` detail views, a `.skeleton` loading row, and an `.empty` fallback block.
