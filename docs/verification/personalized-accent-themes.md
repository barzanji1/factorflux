# Personalized FactorFlux accent themes

## Delivered

Settings → Appearance & Display includes four keyboard-accessible preview cards:
Arctic Teal (default), Rose Pink `#EC4899`, Ember Orange `#F4773B`, and Crimson Red `#DC2626`.
Selections preview immediately and save through a dedicated, authenticated preference endpoint.
Light/dark preferences remain separate.

The existing navy materials, dashboard glass, typography and layout are unchanged.
Staff navigation, controls, chart accents and decorative reflections use centralized
accent tokens. Semantic success, warning, danger and workflow badges keep their original
colors. Contrast-safe text tints are distinct from the exact base accent colors.
Login, customer portal branding, financial calculations and permissions were not redesigned.

## Persistence and isolation

- Additive migration: `migrations/0088_user_accent_theme.sql`.
- `users.accent_theme` is non-null and defaults to `arctic-teal`.
- Applied to the confirmed managed **development** PostgreSQL database only.
- GET/PATCH `/api/user/accent-theme` return only the principal ID and validated theme.
- PATCH enforces staff authorization, strict input, trusted origin and an expected-principal
  header. A stale tab cannot change a newly signed-in account's preference.
- Existing verified session snapshots include the theme without adding a blocking login request.
- Local cache entries are identity-scoped and read before styles render. Logout resets active
  appearance without deleting other users' isolated cache entries.
- Rapid writes are serialized/coalesced. Failed saves revert to the last confirmed value and
  show an error; outdated responses cannot overwrite a newer selection or different account.
- Other tabs synchronize through storage events. Desktop/mobile server synchronization occurs
  on verified login, foreground return and navigation, with deduplicated reads and no new polling.

The external production database was not modified. A future approved release must apply the
additive migration to that database before running the new server code; no startup DDL or
automatic production migration was introduced.

## Verification

- `npm run check -- --pretty false`: passed.
- `npm run build`: passed, including navigation verification.
- `TEST_RUN_LABEL=accent-full-final node scripts/test-backend-isolated.mjs`:
  **806 tests passed, zero failures and zero skips**, using disposable PostgreSQL.
- `node scripts/verify-accent-themes.mjs`: passed against the compiled production frontend
  served locally, with fictional staff identity and API fixtures. Every API request was
  intercepted; no real financial operations or provider communications were performed.
- Desktop: 1440 × 1000. Mobile viewport: 390 × 844. All four themes were captured in settings,
  with all four also captured on the dashboard.
- Verified selection, save feedback, reload persistence, card bounds, no document-level
  horizontal overflow, invariant dashboard geometry, unchanged computed semantic colors,
  exact chart accent RGB, valid Crimson white foreground, and zero browser runtime exceptions.
- Additional theme CSS introduces no animation, blur, backdrop filter or compositing layer.

## Controlled steady-state rendering

One Chromium instance, production build, viewport and fictional dataset were used. Theme order
was alternated across three runs per theme. Each sample excluded 30 warm-up frames and measured
120 frames during scrolling, existing carousel motion and chart hover events.

| Theme | Median frame | P95 frame across runs | FPS across runs |
| --- | --- | --- | --- |
| Arctic Teal | 16.7 ms | 16.8 ms | 60.00 |
| Rose Pink | 16.7 ms | 16.8 ms | 60.00 |
| Ember Orange | 16.7 ms | 16.7–16.8 ms | 60.00 |
| Crimson Red | 16.7 ms | 16.7–16.8 ms | 59.51–60.01 |

Computed backdrop-filter usage was zero for every dashboard variant. This is a comparison of
accent variants against the default in the same compiled build, not a cold-start benchmark,
physical-device test or guarantee for all hardware. The existing carousel animation remains.

Raw measurements and screenshots are generated under `generated-artifacts/accent-themes/`
and intentionally excluded from Git.

## Release status

Development implementation and verification only. **Not deployed.**
