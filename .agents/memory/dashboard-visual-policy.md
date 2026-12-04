---
name: Institutional-finance visual scope
description: Staff BackOffice redesign scope, live-data integrity, and exclusions for login and public surfaces.
---

The user requested a staff BackOffice redesign: 80% modern Tailwind Admin and 20% premium Neon Glass, with layered navy surfaces, restrained cyan/teal/violet accents, and a compact hover-expanding sidebar. This supersedes the previous direction to preserve the older internal neumorphic appearance.

**Why:** The user explicitly requested this new application-wide visual direction while preserving financial calculations, authentication, permissions, and workflows.

**How to apply:** Apply consistently across authenticated staff pages and shared controls. Preserve navigation continuity, responsive layouts, reduced-motion behavior, and saved theme handling. Keep architectural-glass login and public/customer-facing surfaces outside the internal redesign.

The supplied BackOffice reference, not the older pale FactorFlux theme, defines the staff appearance: compact navy workspace, translucent bordered panels, narrow hover rail, and charts visible near the top. The staff material must remain navy even when a legacy light preference is saved. When asked to resolve light-mode behavior, the user explicitly chose “Keep navy in both modes.”

**Why:** The user rejected the first redesign as nearly identical and explicitly required a noticeable structural/material transformation, not toggling dark mode or recoloring isolated cards. They confirmed that preserving light-mode functionality does not require a light staff palette.

**How to apply:** Consolidate competing legacy palettes rather than appending another skin. Verify computed paint after real navigation on both the dashboard and non-dashboard routes: lazy stylesheet loading and route-specific selectors can restore an older palette even when the dashboard looks correct.

Use actual FactorFlux data, never fabricated metrics.

**Why:** The user repeated this requirement explicitly during the redesign.

**How to apply:** Source every KPI, chart, gauge, and comparison from authorized real data and existing financial calculations. Missing or unavailable data must remain an explicit empty/unavailable state rather than sample values or a fabricated zero.

The Arctic Glass prototype is an explicit Agent Dashboard-only exception, not a new shared BackOffice or login theme. Preserve the dashboard layout, KPI carousel, chart/data behavior and financial functionality; do not spread its material to other routes without approval.

**Why:** The user explicitly requested the supplied frosted-glass reference only for the Agent Dashboard and required a checkpoint and a rendering benchmark.

**How to apply:** Keep presentation local, verify neighboring pages after in-app navigation, and disclose any measured rendering trade-off rather than assuming glass has no cost.

The staff migration must cover shared controls and body-level overlays, not just route containers. Keep printable documents unchanged.

**Why:** The user rejected the incomplete migration because Create/Edit Invoice, forms, buttons, and modal windows retained legacy surfaces.

**How to apply:** Use the same staff-scoped material contract for shared primitives and portalled content; exclude document/email previews and print output. Verify actual open forms, dropdowns, focused controls, and mobile states, including translucent legacy surfaces that an opaque-only color scan misses.

Generic button and container styling must respect semantic controls and exact utility-class tokens.

**Why:** A Radix switch is also a button, and a substring match for `border-t` also matches `border-transparent`. Both can silently apply unrelated button/footer paint to a switch.

**How to apply:** Exclude switch roles from generic button skins, use whole-token class matching, and verify computed checked/unchecked colors rather than relying only on state attributes.
