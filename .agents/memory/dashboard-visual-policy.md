---
name: Institutional-finance visual scope
description: Staff BackOffice redesign scope, live-data integrity, and exclusions for login and public surfaces.
---

The user requested a staff BackOffice redesign: 80% modern Tailwind Admin and 20% premium Neon Glass, with layered navy surfaces, restrained cyan/teal/violet accents, and a compact hover-expanding sidebar. This supersedes the previous direction to preserve the older internal neumorphic appearance.

**Why:** The user explicitly requested this new application-wide visual direction while preserving financial calculations, authentication, permissions, and workflows.

**How to apply:** Apply consistently across authenticated staff pages and shared controls. Preserve navigation continuity, responsive layouts, reduced-motion behavior, and saved theme handling. Keep architectural-glass login and public/customer-facing surfaces outside the internal redesign.

Use actual FactorFlux data, never fabricated metrics.

**Why:** The user repeated this requirement explicitly during the redesign.

**How to apply:** Source every KPI, chart, gauge, and comparison from authorized real data and existing financial calculations. Missing or unavailable data must remain an explicit empty/unavailable state rather than sample values or a fabricated zero.
