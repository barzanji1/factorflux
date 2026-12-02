---
name: Numeric page scope and pagination
description: The user's system-wide numeric insights scope and default table page size.
---

Numeric collection/operational pages are in scope for chart sections and top stat rows, not just Admin or the currently open page. Individual record detail pages must not load portfolio-level charts or unrelated analytics.

**Why:** The user initially confirmed “Every numeric page,” then explicitly excluded portfolio-level charts and unrelated analytics on individual record detail pages when requesting instant notification navigation.

**How to apply:** Keep portfolio charts on the corresponding collection pages. Preserve useful record-specific financial information and existing financial workflows on detail pages. Collection summaries must describe the full authorized dataset, not only the visible table page, and retain existing role/assignment restrictions.

The default table page size is 15 in both the client and SQL-backed paginated endpoints.

**Why:** The user explicitly required server-side limits as well as the UI default; a visual slice alone does not satisfy a server-paginated table.

**How to apply:** Keep complete-data operations distinct from table pages. Do not cap report inputs, explicit full-result exports, entity selectors, background jobs, or chat/feed cursors at 15, because that would silently omit records or change workflows.
