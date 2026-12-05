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

Arctic Glass is the exclusive signature design of the Agent Dashboard, not a shared BackOffice or login theme. Preserve its frosted appearance, metallic edges, dimensional surfaces and teal reflections while prioritizing rendering performance. Keep operational pages lightweight and responsive; do not extend the full glass treatment to other pages.

**Why:** The user explicitly confirmed retaining Arctic Glass as the Agent Dashboard's exclusive signature design after reviewing the optimization and its measured trade-offs.

**How to apply:** Keep presentation local, preserve all existing functionality, layouts, authentication and financial logic, verify neighboring pages after in-app navigation, and disclose measured rendering trade-offs rather than assuming glass has no cost.

For the Arctic Glass dashboard, prioritize rendering speed without reverting to the flat design. Simulate frost with static translucent gradients, thin metallic edges, inset highlights and teal reflections; avoid backdrop filters and unnecessary compositing.

**Why:** The user explicitly chose performance optimization while preserving the Arctic Glass identity after the prototype showed slower tail frame times.

**How to apply:** Keep the navy dimensional material dashboard-scoped, retain operational interactions, and compare scrolling, carousel, chart hover and navigation against the original under controlled production-build conditions. Do not claim parity from median frame time alone.

Personal staff accents may recolor navigation, controls, chart accents and decorative reflections without changing Arctic Glass materials. Financial/workflow statuses, errors, warnings and success indicators must retain their semantic colors.

**Why:** The user requested per-user personalization while preserving the existing visual identity and financial meaning.

**How to apply:** Treat accent and status palettes separately; use contrast-safe text tints where necessary, retain the selected base accent for decorative paint, and never share one user's cached preference with another identity.

The staff migration must cover shared controls and body-level overlays, not just route containers. Keep printable documents unchanged.

**Why:** The user rejected the incomplete migration because Create/Edit Invoice, forms, buttons, and modal windows retained legacy surfaces.

**How to apply:** Use the same staff-scoped material contract for shared primitives and portalled content; exclude document/email previews and print output. Verify actual open forms, dropdowns, focused controls, and mobile states, including translucent legacy surfaces that an opaque-only color scan misses.

Generic button and container styling must respect semantic controls and exact utility-class tokens.

**Why:** A Radix switch is also a button, and a substring match for `border-t` also matches `border-transparent`. Both can silently apply unrelated button/footer paint to a switch.

**How to apply:** Exclude switch roles from generic button skins, use whole-token class matching, and verify computed checked/unchecked colors rather than relying only on state attributes.
