---
id: layout.dashboard
tags: [dashboard, analytics, kpi]
applies_to: [dashboard]
---
## Structure
- Header row: screen title + filter `<input class="input" data-filter=".kpi-row,tbody tr">` + primary `.btn .btn-primary` action button (can open a modal via `data-open="modal-create"`).
- Row 1: 3–4 KPI `.card` items in `.grid` showing realistic domain metrics and delta `.badge` tags.
- Row 2: `.grid-2` with primary summary `.table` (5–8 realistic rows) on the left and recent activity `.card` list on the right.
## Must include
- Loading placeholder block with `.skeleton` and an `.empty` state toggled or shown in a secondary tab via `data-tab`.
