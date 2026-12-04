---
name: Login entry and navigation
description: Approved diamond-logo rotation, readiness-based intact-card dissolve, and verified authentication before navigation.
---

Preserve the resting login design exactly. On Sign In, the existing FactorFlux diamond rotates through 360 degrees on its vertical Y-axis with a subtle metallic teal reflection. On successful authentication, dissolve the intact login card into the ready authorized dashboard. The diagonal split and authentication ripple/perimeter effects are superseded and must not return. Never wait for a logo cycle before authenticating or entering. Reduced motion skips the spin and dissolve, not the readiness/continuity handoff. Credential-free optical copies are allowed; never duplicate live form values or change generic glass hover effects.

**Why:** The user explicitly replaced the Liquid Glass Gateway split with the rotating diamond and card dissolve, while requiring the existing login design, authentication and permissions to remain unchanged.

**How to apply:** Authenticate normally, commit verified access and prepare the destination. Use one inert, pointer-transparent optical card copy with no live controls and remapped SVG definitions/references. Keep the original scene until the authorized shell paints, including reduced-motion paths; do not trap dashboard input. Keep transition styling separate from ordinary navigation and preserve every server/route permission check.

Shell readiness, not completion of dashboard data or chart rendering, controls sign-in entry. Load essential authorized data immediately after authentication, but load nonessential charts, analytics, chat and widgets independently without blocking entry.

**Why:** The user explicitly required seamless authentication without changing the resting design. Waiting for all dashboard queries and Recharts measurements held the login scene for seconds; letting heavy analytics compete with entry motion also exceeded its budget.

**How to apply:** Prepare public dashboard code on form intent and start identity-scoped authorized data after verified authentication. Reveal the mounted authorized shell and keep optional rendering off the entry-critical path. Use no fixed delays. Measure click-to-authentication, first visible dashboard paint and usable navigation separately on the production build, including blocked analytics and reduced-motion paths.

The login page intentionally loads eagerly. Anonymous home visits should enter login without first mounting the authenticated loading shell.

**Why:** The user reported a bare “Loading…” screen before sign-in. They subsequently explicitly requested a pure HTML/CSS FactorFlux logo splash before JavaScript loads; that intentional branded state is allowed, not an unstyled loading flash.

**How to apply:** Keep authenticated pages lazy and treat cached-session hints only as entry-page selection, never authentication. Preserve remembered-session and deep-link behavior.

Awaiting a route import alone does not guarantee that its first React.lazy mount avoids a Suspense fallback. A prepared component must choose its resolved implementation once per mount, not switch types on later renders.

**Why:** A cold/throttled production-build check still exposed loading frames after awaited imports; changing implementation types after mount would instead reset form state.

**How to apply:** Verify both startup and sign-in frame-by-frame on the production build, including reduced-motion/mobile paths. Check route guards and form-state continuity when changing lazy loading.

Commit verified authentication and prepared access state before a synchronous history navigation; do not rely on an awaited import to give React time to render.

**Why:** Downloading destination code alongside login removed an accidental network delay. In the production build, batched authentication updates had not committed when Wouter mounted the guard, so it saw signed-out state and redirected back to a freshly mounted, empty login form. Development's slower module loading hid the race.

**How to apply:** Keep the successful session and permissions commit atomic before changing history. Test cold and cached production assets, not just development. Preparing a route must not weaken fresh permission checks; discard abandoned preparations and commit the chosen snapshot before navigation.
