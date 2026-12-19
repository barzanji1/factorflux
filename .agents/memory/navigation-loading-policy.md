---
name: Navigation loading continuity
description: Avoid large gray placeholder flashes and layout jumps during sidebar navigation.
---

Customer dashboard timing ends at usable data, not the first appearance of navigation. Measure sign-out to redirect initiation separately from the destination document load.

**Why:** A customer can see the shell before the first invoice or summary is ready. A delay after a verified logout can also occur outside the portal itself.

**How to apply:** Compare compiled builds under matched request delays, without a concurrent full regression run competing for CPU. Never skip device cleanup or server revocation for faster timings.

Include native record/alert anchors, shared relation links, form create/edit
buttons and location assignments in navigation audits, not only sidebar
buttons and router links. Internal staff destinations must use the shared
router-backed link while API downloads, external links and modified clicks
retain native browser behavior.

**Why:** Sidebar/history-only recordings stayed clean while plain anchors in
profiles restarted the document, exposing the cold-entry startup mark and
route fallback even with a warm route and cached data.

**How to apply:** Record document-navigation events and changed frames across
execution-context replacement. An in-page recorder alone can disappear during
the very reload it must detect. Keep cold-entry UI for genuine entry, not
internal navigation; do not hide reloads with animation or delete valid CSS.

Audit data-pending branches as well as Suspense boundaries. Preserve record
headings and usable back controls while cold data loads; do not return a
route-wide skeleton from an individual record's query branch.

**Why:** Warm invoice journeys passed while cold carrier, task and fuel
detail queries still explicitly rendered the same route skeleton.

Canonicalizing compatibility URLs must replace, rather than append, browser
history entries.

**Why:** Wouter redirects do not default to replacement in this project.
Pushing a canonical URL left the old alias behind, so Back returned to the
alias and immediately navigated forward again.

**How to apply:** Include compatibility aliases and cold nested records in
forward/back recordings, not only sidebar destinations and warm records.

Do not treat initial record-data arrival as a status revision and invalidate
reads that just fetched. Keep explicit fresh-on-mount checks for action gates,
document status and audit timelines, plus invalidation for real changes.

**Why:** The initial invoice-status effect doubled navigation reads; simply
removing all refreshes would instead hide new events or actionable state when
returning to a cached record.

Keep page structure and the current design visible while destination data loads; do not replace recognizable content with large gray blocks. Coverage must include every internal page, not only Calendar or pages using shared insights.

**Why:** The user repeatedly described initial loading placeholders as the old system flashing during sidebar navigation. Their Calendar screenshot identified a skeleton/layout issue distinct from route permission checks, and they explicitly clarified that it happens on every page.

**How to apply:** Keep loading geometry close to the loaded view, retain data-independent structure such as calendar dates, and show explicit loading labels rather than fabricated zero values. Verify real sidebar clicks with deliberately slow requests, including the pending frame—not just a screenshot taken after loading finishes. Preserve access checks and data freshness.

Viewport containment is a separate requirement from loading paint. An overflow-hidden shell does not reliably clip absolutely positioned descendants whose containing block is outside that shell; keep the viewport and scrolling-content containers positioned.

**Why:** Invisible screen-reader labels extended the document below the visible application, creating a blank bottom region despite apparently correct shell dimensions. Restyling skeletons could not fix this.

**How to apply:** Check document height, window scroll position, and shell bounds during real sign-in and navigation, not only the loaded page's appearance. Keep inner-content scrolling functional and preserve accessible labels rather than deleting them.

Keep the inline FactorFlux startup mark for initial entry, but retain the real source page while an internal destination's code prepares. Do not cover usable content with navigation skeleton overlays or replace authenticated chrome with a loading screen. First-data placeholders belong only inside page content.

**Why:** The user subsequently reported that skeletons and preloading still did not fix production navigation, and explicitly requested root-cause architecture fixes without artificial delays or animations masking loading. Preserve the approved Neon Glass interface.

**How to apply:** Keep the shell and source content usable while destination code prepares; show immediate link intent and accessible navigation feedback. Revalidate verified permissions in the background without weakening server authorization. Reveal destination structure progressively without waiting for all APIs. Preserve cancellation, revocation, reduced motion and history/query strings. Measure compiled assets, cached visits, actual painted frames and graph intro delays; distinguish first destination paint from settled data and deployed-site timings.

Do not use whole-window native view-transition snapshots for ordinary staff page navigation. Reserve them for the explicit login fade.

**Why:** A production-build pointer test caught a 156px sidebar collapse during whole-window transitions: snapshot overlays interrupt the live sidebar's hover/focus behavior. The shared pending content state does not require a whole-window animation.

**How to apply:** Keep navigation feedback content-only and measure sidebar width after actual pointer clicks while assets and API responses are delayed. Preserve normal hover expansion when the user deliberately enters or leaves the rail.

The desktop sidebar and header belong to the signed-in session, not to each page. Route-owned chrome calls should reuse the shared host rather than mount another rail or header; mobile drawers remain independent.

**Why:** Width continuity checks passed while navigation rebuilt the sidebar; later production-build measurements found the header was still removed on every navigation. The user requested permanent shell ownership, not more loading states.

**How to apply:** Assert the same connected shell, sidebar and header nodes across route changes, not merely stable geometry. Preserve route titles/actions, pinning, scroll, focus, live notifications and permission-filtered links.

The user identified the recurring visible “legacy flash” as light-gray loading
skeletons on the dark background, not a navigation bug. Loading placeholders
must use dark navy tones (`#1e3a5f` or similar), including shared page, table
and chart placeholders.

**Why:** Repeated navigation changes did not address the mismatched placeholder
palette the user was seeing.

**How to apply:** Inspect the actual pending-state colors and CSS cascade first.
Do not change routing, add delays, or hide placeholders to fix a palette mismatch.
Verify rendered loading colors, including when the staff theme is navy in both modes.
