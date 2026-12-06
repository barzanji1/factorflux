# Carrier Profile Aging Snapshot refinement

## Scope and cause

Only Aging Snapshot was changed. The old visualization explicitly applied a gray
two-layer drop shadow, rounded segment ends, perspective and an X-axis rotation;
these produced the bright strip and capsule appearance. They were replaced with
a small-radius segmented bar, static metallic gradients and one-pixel dividers.
The existing card, header/report link, background, surrounding charts and layout
were not changed.

The total still comes from the existing sum of financial-summary aging amounts.
No endpoint, financial calculation, data mapping, authentication, notification,
database or dependency changes were made.

## Behavior

- Outstanding total appears above the bar.
- Exact proportional widths use existing bucket balances; tiny balances are not
  inflated to artificial minimum widths.
- Percentages appear only when measured segment width can fit the label.
- Native hover tooltips retain actual category/balance and include percentage.
  Segments also have keyboard focus and accessible names.
- Positive categories and balances appear in the legend; zero categories appear
  in a compact separated footer.
- Very small shares use `<0.01%` in their full tooltip rather than claiming zero.
- Current, 1–30, 31–60, 61–90 and 90+ retain the existing semantic palette,
  independent of the four personalized accent themes.
- The existing “No open funded receivables.” empty state remains intact.
- No animation, backdrop filter, large-area shadow or additional request/polling
  was introduced.

## Verification

- **828 regression tests passed** across 157 files, with zero failures/skips:
  `carrier-aging-1` (470 tests) and `carrier-aging-2` (358 tests), isolated databases.
- `npm run check -- --pretty false`: passed.
- `npm run build`: passed, including the production shell/theme guard.
- Browser checks passed at desktop 1440×1000, tablet 820×1180 and mobile 390×844.
- Card dimensions matched the before capture exactly:
  desktop **659×310**, tablet **714×310**, mobile **352×318**.
- Five positive categories, a one-cent narrow category, all-zero balances and an
  empty dataset passed at a narrow 320px viewport. All four combinations retained
  the same **318px** outer card height and had no horizontal overflow.
- All four accent themes retained identical computed semantic segment colors.
- Exactly one existing financial-summary request occurred per profile visit.
- Browser screenshots used fictional intercepted data, not production/customer
  records or the mockup's financial values.

## Evidence

Run `AGING_UI_LABEL=after node scripts/verify-carrier-aging.mjs` against the
development workflow on port 5000. The before capture was made before UI edits.
Screenshots and structured results are in:

- `generated-artifacts/carrier-aging/before/`
- `generated-artifacts/carrier-aging/after/`

These generated outputs remain ignored rather than entering Git history.
Browser verification rendered the real frontend with fictional API fixtures;
an actual signed-in customer/staff session was not tested.

No live messages, provider configuration, production data changes or deployment
were performed.
