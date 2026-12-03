---
id: layout.table
tags: [table, records, inventory, admin]
applies_to: [table]
---
## Structure
- Toolbar `.row`: screen title + live search `.input` (`data-filter="tbody tr"`) + `.tabs` filter pills (`data-tab`) + primary `.btn .btn-primary`.
- Main `.card` wrapping `<table class="table">` with 5–8 realistic rows, status `.badge` cells, and row action `.btn .btn-ghost`.
## Must include
- Sortable-looking column headers, a `.skeleton` loading row, and an `.empty` state block.
