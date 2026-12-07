---
name: Shared component CSS boundary
description: Keep reusable component modules importable by the existing Node server-rendering tests.
---

Load shared component styles through the staff application stylesheet entry, not directly from reusable TSX modules exercised by Node rendering tests.

**Why:** The existing Node/tsx test runner does not install a CSS loader. A direct CSS import in a reusable component prevents the entire importing test module from loading, even when the production browser build succeeds.

**How to apply:** Keep component imports usable without a browser asset loader; register matching class-scoped styles at the staff entry and run both component rendering tests and the browser build when adding shared styling.
