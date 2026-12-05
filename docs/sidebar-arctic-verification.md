# Restrained Arctic sidebar verification

## Scope
The existing Sidebar aside receives one dedicated class and one local stylesheet.
No navigation handlers, destinations, permissions, icons, typography, spacing,
dashboard content, authentication, backend or financial logic changed.

Static dark navy/slate gradients, inset metallic borders and teal edges provide
the material. Only the employee card and active destination receive frosted
gradients. Other items remain flat with a subtle hover tint; footer/group
controls retain their existing behavior and have visible keyboard outlines.
No backdrop blur, filters, decorative animations, will-change or new
compositing instructions were introduced.

The stylesheet intentionally uses a named layer with important, aside-scoped
paint rules. This outranks the legacy generic dialog-button adapter when the
sidebar is portalled into the mobile Sheet, without changing global controls
or escalating selector specificity. Existing border widths are retained.

## Checks
- TypeScript check and production build passed.
- All **205 client regression tests** passed, including navigation, sidebar
  state, permissions, authentication-entry and native logout checks.
- The compiled browser test exercised desktop 1440×1000, tablet 820×1180 and
  mobile 390×844. Five original/updated views cover desktop/tablet collapsed
  and expanded rails plus the mobile drawer.
- Menu destinations, active state, group hierarchy, every menu-item rectangle
  and font metrics, employee-card geometry, footer geometry and rail dimensions
  match the original exactly. No horizontal overflow was found.
- Actual pointer clicks exercised group toggles, theme switching/restoration,
  pin/unpin, carrier-list navigation, browser Back, pin persistence after
  reload, focus expansion and mobile drawer dismissal.
- Updated rail, employee card and active item retain gradient paint on all
  five views. Ordinary items have no gradients. Computed backdrop-filter and
  filter are `none`, and will-change is `auto` on the checked surfaces.
- No browser runtime errors.

Browser checks use the real compiled frontend and fictional staff/carrier API
fixtures, not production data or a real signed-in staff session. No backend
writes or live providers were needed. Responsive Chromium viewports are not
physical-device or Safari/Firefox certification.

## Rendering sample
Identical local compiled-frontend harness, browser setup, fixtures and viewport;
three rounds of 120 frames each for navigation scrolling and hover expansion
before and after. Both runs reload a fresh profile before sampling.

| Scenario | Before median frame interval | After median frame interval | Before median-of-round P95 | After median-of-round P95 |
| --- | --- | --- | --- | --- |
| Sidebar scrolling | 16.7 ms | 16.7 ms | 16.8 ms | 16.8 ms |
| Hover expansion stress | 16.7 ms | 16.7 ms | 116.7 ms | 116.7 ms |

Scroll P95 across rounds: before 16.8/16.7/16.8 ms; after 16.7/16.8/16.8 ms.
Hover P95: before 116.7/116.7/133.4 ms; after 116.8/116.7/116.7 ms.
The hover stress sample has pre-existing long frames; the new material does not
remove them or produce a measurable regression in this sample. These local
measurements are not a universal 60 FPS guarantee or production telemetry.

## Evidence
`scripts/verify-sidebar-arctic.mjs` reproduces the compiled browser comparison.
Original and updated screenshots and raw results are under
`generated-artifacts/sidebar-arctic/`, with desktop/mobile comparison images.
Generated evidence is excluded from Git and deployment.

No deployment was performed.
