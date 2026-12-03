# Staff navigation: root causes and verification

No deployment was performed. The pre-change checkpoint is `3d59d08`.

## Proven rendering paths

1. **Native record anchors restarted the application.** Actual pointer clicks
   on a broker's invoice tab generated a new document, destroyed shell identity,
   displayed the inline startup mark, and then displayed the route fallback.
   Sidebar-only and warm-history tests had missed this separate path. Carrier
   create/edit buttons, Download Back, admin submissions, invoice Vault links,
   bulk alerts and shared related-record links also bypassed the router.
2. **Record queries directly returned route skeletons.** Carrier, task and
   fuel-advance pending branches returned `RouteLoading` independently of
   Suspense. Broker and carrier-edit pending branches contained large pulsing blocks.
3. **Compatibility redirects trapped Back.** Email-log and ticket aliases
   appended the canonical destination. Back returned to the alias and immediately
   navigated forward again; the registered-route browser test reproduced this.
4. **The protected marketing entry was still live.** The old standalone landing
   screen omitted staff navigation and linked to an obsolete agent-login URL.
   Authenticated bookmarks now replace to the existing dashboard.
5. **Initial status arrival restarted invoice reads.** The status effect
   invalidated freshly fetched document/action/timeline queries on entry.
   Initial data no longer counts as a revision; fresh reads on mount and real
   record/status-change invalidation remain.

The recorded sidebar/history frames already used the approved navy palette.
No delayed theme toggle or stylesheet was identified as the cause of those
frames. Existing valid CSS was not deleted or covered with more overrides.

## Changes

- Shared `StaffLink` keeps staff records in the router; external/API/download
  destinations and modified clicks retain browser semantics.
- One permission-aware pointer/focus intent listener preloads route code and
  exact record-query keys. It preserves five-second record freshness,
  deduplication, cancellation, mutation invalidation and constrained-link opt-out.
- Sidebar and operational record buttons expose intent metadata without
  restructuring their controls or changing their existing click actions.
- Cold records keep headings and usable back controls while fetching their
  data. No route-wide skeleton, overlay or artificial delay was added.
- Compatibility redirects explicitly replace history.
- The authenticated shell stays outside page Suspense. The legitimate
  first-entry/startup and genuine code-loading boundaries remain.

No backend route, authorization rule, financial calculation, authentication
workflow, production schema or printable document was changed.

## Production-bundle browser evidence

The compiled bundle was served without HMR; authenticated API requests used the
running application's API. These are local compiled-build measurements, not
published-host or WAN latency.

| Actual pointer/history action | Before | Final verification |
| --- | ---: | ---: |
| Cold broker invoice link | 678ms | 525ms |
| Browser Back to broker | 45ms | 98ms |
| Warm broker invoice link | 563ms | 100ms |
| Invoice internal Back | 112ms | 104ms |
| Browser Back to invoice | 102ms | 74ms |
| Browser Forward | 124ms | 121ms |

Timing is action initiation to the first destination frame/heading, not the
completion of every background request. The cold route did not meet 200ms.
Before the fix, fast browser Back could restore a cached *document* rather than
preserving SPA shell continuity.

Final assertions passed for **101 sidebar/history/compatibility journeys**
across **47 destination URLs**, plus **28 record/form/back-action journeys**:
no route-wide skeleton samples, startup samples, pale-surface samples or shell
replacements. Record/form journeys generated no document navigations, including
actual Create/Edit Carrier, Download Back and payout-related-record clicks.
The final warm invoice entry issued at most one read each for document status,
available actions and timeline.

Record links used existing invoice data. Since available invoices had no broker
association, that tab used a browser-only association fixture; no database rows
or financial amounts were modified. Carrier, broker and payout records existed.
Task, load and fuel listings were empty, so those nested checks cover cold and
missing-record guards, not populated-record UI. Public portals/login and the
isolated design preview are outside staff-shell continuity. This was an admin
Chrome audit, not exhaustive role, modal, mobile or cross-browser coverage.

## Checks and reproducibility

- Typecheck and production build passed.
- Focused navigation/record suite: **63 passed**.
- Complete discovered suite: **598 passed, 15 failed, 613 total**.
- Checkpoint suite under equivalent isolated fixtures: **587 passed, 15 failed,
  602 total**. The failure names match; there are no new failures.
- The source-wide TypeScript syntax-tree guard rejects unhandled literal
  internal anchors and document assignments; intentional downloads, authentication
  entry and existing explicit router handlers are excluded.
- The full suite remains **not green**. Existing failures include stale visual
  assertions, outdated mock imports, absent legacy test paths and integration
  fixture expectations. They were not hidden or fixed by changing financial code.

The full suites used disposable PostgreSQL with migration-owned objects and
fictional defaults. Never run mutation-capable integration tests against the
staff or production database merely to reproduce this audit.

Browser runners:

- `scripts/verify-production-performance.ts` serves the production bundle.
- `scripts/verify-navigation-history.mjs` records sidebar, browser history and
  registered-route entry paths. Enable `NAV_HISTORY_ASSERT`,
  `NAV_HISTORY_EXTENDED`, `NAV_HISTORY_ALL` and `NAV_HISTORY_REGISTERED`.
- `scripts/verify-record-navigation.mjs` records actual pointer clicks, document
  events, network timings and changed frames across execution-context replacement.
  Enable `RECORD_NAV_ASSERT` and `RECORD_NAV_NESTED`.

Generated evidence is deliberately excluded from Git:
`generated-artifacts/system-navigation/navigation-evidence.html` contains the
steppable filmstrip, sanitized Chrome traces, network timings, inherited
failure names, coverage limits and complete diff. Raw reports and the all-route
trace remain in that directory.
