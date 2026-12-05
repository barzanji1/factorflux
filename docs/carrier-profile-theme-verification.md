# Carrier Profile theme verification

## Root cause and repair
Several shared profile components retained hardcoded light surfaces after the
FactorFlux navy theme migration. The sources included severity banners
(`#fff0ef`, `#fff8e8`, `#eef8fa`), dispatcher/driver headers, document and empty
panels, bank table headers, communications containers and the customer-access
panel's light gradient. Existing global normalization did not cover these
arbitrary colors and gradients.

The repair uses a shared `CarrierProfileSurface` context and existing
`--ff-backoffice-*` tokens. Shared profile sections, fields, documents, empty
states, drivers, financial summaries, chat, notes and portaled dialogs consume
the same context. Reused email, table/stat and access-management components
retain their default appearance elsewhere; access management received only an
optional appearance prop and scoped presentation styles.

The shared profile column container also permits its scrollable tables to
shrink on phones. This fixes clipped content without changing section order,
column breakpoints or typography. No individual carrier-ID rules, page-level
color-remapping stylesheet, global theme changes, new glass effects or
animations were added.

## Controlled browser verification
Real compiled application builds were compared: the Git baseline before this
repair and the completed candidate. The browser supplied isolated fictional
API responses rather than accessing or changing customer records. Authentication
and financial behavior were not changed or independently requalified.

Command: `node scripts/verify-carrier-profile-theme.mjs`, with
`CARRIER_THEME_LABEL=before` or `after` and the corresponding compiled frontend.

- Desktop: 1440 × 1000.
- Tablet: 820 × 1180.
- Mobile: 390 × 844, Chromium viewport emulation.
- Two fictional carrier profiles across `/clients/:id` and `/carriers/:id`.
- Profile, Notes, Communications and Messages tabs, with notes expanded.
- Expanded customer-access panels, all three alert severities, bank/table and
  document/driver containers, plus the portaled Add Driver dialog.
- Existing Edit Carrier subpage checked at all three viewport sizes without
  modifying its workflow.

Results: **28 scenarios passed**, **zero runtime errors**, **zero remaining
detected light-surface occurrences**, and no clipped profile containers or
viewport overflow in the candidate. The baseline contained **54 repeated
light-surface occurrences across those scenarios**, not 54 distinct components.

Artificially delayed fixture record reads exercised loading backgrounds:
418 candidate frame samples exposed no light shell background at the sampled
screen locations. The check measures the visible surface, not a hidden body
background behind an opaque shell.

### Small rendering-performance check
Same Chromium harness, compiled builds, fictional data and desktop viewport;
120 animation-frame intervals during scripted profile scrolling per build:

| Build | Median interval | P95 interval |
| --- | ---: | ---: |
| Baseline | 16.7 ms | 16.8 ms |
| Candidate | 16.7 ms | 16.7 ms |

This is a controlled smoke benchmark, not production telemetry, a comprehensive
load test or a claim about physical-device/browser performance. No new polling,
render-loop effects, blur or additional compositing effects were introduced.

## Build and isolation
- TypeScript check passed.
- Production build passed; existing configuration/chunk/dynamic-import warnings
  remained.
- Global theme styles, backend, permissions, financial logic and notification
  processing were not modified.
- No accounts, customer records or database schema were changed.
- No production changes, email/push delivery or deployment occurred.
- Temporary verification servers were stopped and their automatic port mapping
  was removed.

Before/after screenshots and machine-readable results are retained in the
ignored `generated-artifacts/carrier-profile-theme/` directory.
