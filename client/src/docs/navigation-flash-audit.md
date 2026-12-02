# Navigation flash: production-bundle investigation

## Finding

The publicly served frontend is behind the workspace implementation. Fresh,
no-cache HTML requests to both verified FactorFlux domains returned the older
entry bundle. That frontend still renders the retired page-sized navigation
skeleton and recreates the page header. The current compiled frontend does not.

This is a **published-version mismatch**, not evidence that another fade,
delay, loading screen, or permission relaxation is needed. No production
deployment or database change was made.

The reported flash was reproduced using the **exact public frontend assets**
served by `https://factorflux.io`, hosted in a temporary test process against
the normal development authentication and API. It was not a signed-in session
against the production database, and its API timings are not production timings.

## Checkpoint

Local Git checkpoint: `8a21e44` — “Checkpoint before navigation flash investigation”.
This preserves the already-corrected application before this investigation's
verification-only changes.

## Concrete version evidence

| Frontend | Entry JavaScript | Entry CSS | Staff application |
| --- | --- | --- | --- |
| Served by factorflux.io / factorflux.co | `index-D9kcwqdP.js` | `index-DIE9mVbA.css` | `App-Bd2GvNdV.js` |
| Recorded workspace production build | `index-Bzuno8Aa.js` | `index-B2wze61a.css` | `App-C6_RKTvj.js` |

After adding the build guard, a final rebuild emitted `index-DShdJz30.js` and
`App-CGaARiz1.js` with the same entry CSS. Eleven additional core journeys
against that final output passed with the zero-flash/zero-removal assertions
enabled. These final-run frames/traces are in `current-final/`.

Published HTML had `Cache-Control: no-cache`; a fresh request still selected
the older entry. The discrepancy therefore exists at the serving build, not
only in one browser's cached page.

The published staff JavaScript contains:

- A `data-navigation-pending` portal with `ff-loading-navigation-pending__content`.
- `ResizeObserver`-measured overlay geometry and temporarily inert page content.
- Route-dependent legacy shell classification (`ff-neu-root` versus `ff-app-shell`).
- Page-owned header replacement, confirmed by DOM removal observation.

The current staff entry has one stable
`ff-neu-root ff-financial-dashboard-shell ff-institutional-root` wrapper.
The session-owned sidebar/header host remains mounted. Navigation preparation
loads destination code without covering the current page; Suspense stays inside
the content viewport. The saved theme initializer precedes the entry module.
The existing login-only transition was not changed.

## Browser evidence

Chrome DevTools Protocol tracing captured `devtools.timeline`, user-timing marks
and loading events. This Chrome run did not emit screenshot events into the
trace; the separate `Page.startScreencast` recording saved every available
changed frame as timestamped JPEG evidence. Animation-frame probes measured actual computed backgrounds,
route headings, fallback presence and DOM-node continuity after click/popstate.

| Measurement | Published assets | Current production build |
| --- | ---: | ---: |
| Navigation journeys | 11 | 33 |
| Animation-frame samples | 501 | 2,324 |
| Saved screencast frames | 661 | 1,506 |
| Samples containing legacy light surfaces | 501 | 0 |
| Navigation loading/overlay samples | 62 | 0 |
| Header removals | 11 | 0 |
| Current build's shell/sidebar removals | Not comparable: old host marker absent | 0 / 0 |
| Uncaught browser exceptions | 0 | 0 |

These are instrumented frame counts, not inferred milliseconds. Screencasting
and tracing add overhead; frame-sample counts must not be presented as live-site
latency benchmarks. Pale surfaces in the published-asset comparison persisted
under its saved-light preference, rather than occurring only for one frame.

The current build covered sidebar clicks, browser Back/Forward, and the actual
invoice detail “Back to Invoices” button. Destinations included Dashboard,
Invoices/detail, Admin, Carriers, Documents, Tasks, Expenses, Reports, Factoring,
Payments, Fuel Advance, Brokers, Audit Log, Pay Statements and Team Chat.
Back/Forward probes showed the destination heading in their first measured
post-popstate animation frame, rather than an intermediate legacy route.

There is no claim of universal coverage across all browsers, every route/state,
long-offline sessions, or an authenticated production session.

## Diff

No additional runtime workaround was justified: the current application passed
before any application changes in this investigation.

- Added `scripts/verify-navigation-history.mjs`: real-auth, read-only pointer,
  internal Back and browser history journeys; performance traces, screenshots,
  computed-paint probes and persistent shell identity assertions.
- Added `scripts/verify-navigation-build.mjs`: checks fresh compiled output for
  the stable Neon Glass shell, persistent host, early theme initialization, and
  absence of the retired navigation overlay.
- Added that guard to `npm run build`, so it also runs on future release builds.
- Extended `scripts/verify-production-performance.ts` with an opt-in public-asset
  comparison mode. Only public HTML/assets use the selected HTTPS origin;
  authentication and all APIs always use development.
- Added this investigation report. Runtime routes, business calculations,
  authentication, permissions and animations were left unchanged.

## Verification

- `npm run check` — passed.
- `npm run build` — passed.
- `node scripts/verify-navigation-build.mjs` — passed.
- Negative check against the captured published legacy application — the
  automatic build guard correctly rejected it.
- Navigation controller, lazy-page, navigation architecture, route permission and
  shared BackOffice control regressions — **35 passed, 0 failed**.
- Current compiled browser run — 33 read-only journeys, zero observed legacy,
  fallback or shell-replacement frames.

Reproduce the current compiled comparison:

```sh
npm run build
node scripts/verify-navigation-build.mjs
NAV_HISTORY_EXTENDED=1 NAV_HISTORY_ASSERT=1 \
  PRODUCTION_BROWSER_SCRIPT=scripts/verify-navigation-history.mjs \
  npx tsx scripts/verify-production-performance.ts
```

To inspect the exact currently published assets without production API access:

```sh
VERIFY_PUBLISHED_ASSET_ORIGIN=https://factorflux.io \
  NAV_HISTORY_OUTPUT=generated-artifacts/navigation-history/published \
  PRODUCTION_BROWSER_SCRIPT=scripts/verify-navigation-history.mjs \
  npx tsx scripts/verify-production-performance.ts
```

Evidence is excluded from Git/deployment under
`generated-artifacts/navigation-history/`: each comparison has a `report.json`,
DevTools-loadable `trace.json` and individual JPEG frames; `comparison.json`
summarizes both runs.

## Release boundary

The public domains will continue using the older frontend until the current
verified build is deliberately released. No deployment was performed, as
requested. Rewriting current navigation again would not update the already
published bundle.
