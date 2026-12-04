---
name: Performance audit safety
description: Avoid false unused-code findings and misleading startup bundle measurements.
---

Use compiler diagnostics and the complete import/build graph for unused-code removal, not identifier text counts alone.

**Why:** React bindings can be used implicitly under this project's preserved JSX settings and test transforms. CSS build plugins and ambient declarations can also look unreachable to a browser-entry-only scan.

**How to apply:** Check compiler usage, build scripts, declarations, and module side effects before deleting candidates. Keep required implicit JSX imports.

Report the initial visible route's full JavaScript dependency closure separately from the entry chunk and the entire site's output.

**Why:** A lazy login adds dependencies after the entry loads. Code splitting can reduce startup substantially while increasing whole-site compressed output.

**How to apply:** Measure emitted file bytes and compression consistently, disclose both startup and total sizes, and verify the production resource graph rather than development-server module requests.

Do not equate loading-state continuity checks with fast navigation. When the user reports deployed delays, measure the live site's click-to-route and click-to-populated-content times, including repeat visits with no new chunk requests, before proposing more placeholders.

**Why:** Local compiled-bundle checks passed for layout continuity while the user still experienced production navigation delays. A clean layout assertion does not establish a latency budget, and a cached route can still wait on a network prerequisite.

**How to apply:** Separate code downloads, authorization preparation, page-data requests, and main-thread work. State the test location, cache conditions, and what “rendered” means; do not present local harness timings as deployed-site measurements.

Benchmark a visual skin only after confirming its actual computed paint. A class name or loaded stylesheet is not proof that legacy surface guards allowed the new material to render. Compare an already-loaded page with the skin enabled/disabled in alternating runs, and check a neighboring route through in-app navigation rather than a fresh document.

**Why:** High-specificity legacy paint rules made an initial prototype appear active while suppressing its gradients and shadows. Separate cold runs also mixed data-loading costs into material measurements.

**How to apply:** Assert computed backgrounds/shadows, keep the same browser/data/geometry for paired samples, and report median frame time, slow-frame percentiles and environment limitations separately.

Retain benchmark measurements before running auxiliary interaction assertions, and report route commitment separately from populated charts.

**Why:** A valid timing run can otherwise be lost to a later UI-test timing error. A fast route commit can still precede chart readiness, so it does not prove navigation parity.

**How to apply:** Save raw samples independently of follow-on assertions, respect existing interaction transition locks, and disclose all requested readiness endpoints and missed targets.
