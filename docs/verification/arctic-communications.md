# Arctic Communications and Earl verification

## Scope

Team Chat and Earl only: scoped static navy/metallic styling, existing accent
tokens, local conversation searches, existing-message previews, grouped messages,
and compact announcements. Earl adds a static metallic FactorFlux mark, personalized
welcome, four operational prompts, safe financial tables and visit-only history.

No changes to backend endpoints, authentication, financial operations, notifications,
global theme styles, persistent navigation, Documents or Factoring. No new polling,
provider calls, packages, deployment or production writes.

History is deliberately in memory, not a cross-device or permanent transcript store.
Account identity changes remount Earl. Archived history strips confirmation tokens.
Existing action approval remains server-enforced through its original endpoint.
Unsupported calling, upload, pinning and reaction controls were not fabricated.

## Checks

- Full isolated regression suite: **839 passed, zero failures, across 159 files**.
- Six focused helper/style tests passed, including archived approval-token removal.
- TypeScript check and production build passed; pre-existing chunk-size warnings remain.
- **17 Chromium interaction/layout checks passed** using fictional API fixtures.
- Desktop 1440×1000; tablet 1024×768; mobile 390×844; keyboard-sized 390×540.
- Checked actual pointer/key messaging, editing/deleting, inline replies, draft
  restoration, searches, noticeboard/emoji controls, Earl tables/cards, explicit
  action approval, history restoration, all four themes and reduced motion.
- No browser exceptions in the completed scripted checks.

The testing helper documented by the platform was unavailable, so checks used the
existing real Chromium/CDP harness. The fixture server was removed after testing;
application authentication was never disabled. These are not live-provider or
physical iOS/Android tests.

## Controlled production-client measurements

Frozen baseline: `21b007d`. Three interleaved rounds, separate cold browser profiles,
identical fictional API responses, same desktop viewport and workloads. Results
below are medians of the three per-run measurements. Differences are descriptive,
not claims of statistical significance.

| Page | Metric | Before | After |
| --- | --- | ---: | ---: |
| Chat | Scroll median | 16.7 ms | 16.7 ms |
| Chat | Scroll P95 | 83.4 ms | 66.7 ms |
| Chat | Typing median | 99.9 ms | 83.3 ms |
| Chat | Typing P95 | 116.7 ms | 83.4 ms |
| Chat | Sidebar navigation | 176.6 ms | 183.9 ms |
| Chat | Cold route ready | 2533.0 ms | 2821.1 ms |
| Earl | Scroll median | 16.7 ms | 16.7 ms |
| Earl | Scroll P95 | 16.8 ms | 16.8 ms |
| Earl | Typing median | 16.7 ms | 16.7 ms |
| Earl | Typing P95 | 16.8 ms | 33.3 ms |
| Earl | Sidebar navigation | 225.2 ms | 174.9 ms |
| Earl | Cold route ready | 2566.5 ms | 2700.1 ms |

Chat scroll-sample long tasks decreased from 7 to 6; Earl remained at 0.
Measured journey API totals remained Chat 39 and Earl 29. No extra polling was added.

**Strict performance acceptance remains open.** Chat's inherited stalls remain;
cold readiness was 134–288 ms slower; Earl's typing P95 increased by one frame.
The measurements do not establish sustained 60 FPS or a universal no-regression
claim. Shared-shell startup and rendering deserve further profiling before making
that claim; this change does not broaden into those shared systems.

## Evidence and reproduction

Ignored local evidence lives under `generated-artifacts/chat-earl/`: before/after
desktop/tablet/mobile screenshots, both pages in four themes, raw performance JSON,
and the browser verification result. The self-contained HTML comparison is generated
by `node scripts/build-arctic-communications-report.mjs`.

For performance reruns, supply the frozen baseline production frontend at
`generated-artifacts/chat-earl/baseline/dist/public`, build the candidate into
`dist/public`, then run `node scripts/benchmark-arctic-communications.mjs`.
Do not run other builds or tests concurrently with measured rounds.

For UI checks, explicitly start the test-only fixture server with
`node scripts/test-support/serve-communications-fixture.mjs`, then run
`node scripts/verify-arctic-communications.mjs`. Stop that server afterwards.
It serves only compiled frontend files and fictional in-browser API responses;
unintercepted backend requests fail closed. Never publish it as the application.
