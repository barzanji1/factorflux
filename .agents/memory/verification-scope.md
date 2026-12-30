---
name: Verification scope
description: How much testing and reporting the user wants on FactorFlux work (set 2026-12-30)
---

Optimize for speed and cost on all FactorFlux development.

- Run targeted tests for what changed; reuse existing tests. Type check and build when relevant.
- Full regression only for major releases or significant architectural changes.
- Keep targeted security and data-integrity tests for authentication, permissions, financial logic and database changes.
- No repeated audits or unnecessary browser testing. Stop when acceptance criteria are met.
- Reports: changes completed, targeted tests passed, genuine blockers.
- No production deploy without approval.

**Why:** the user asked; long validation runs were delaying delivery.
