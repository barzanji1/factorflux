# Agent Dashboard financial overview

Verified December 5, 2026 (America/Denver). No deployment.

## Scope

The financial overview has six compact Arctic Glass panels: cylindrical monthly
collections, gradient invoiced/collected areas, funded-AR portfolio distribution,
funded-AR aging, paid-advance/cash-application activity, and a guarded capital
utilization gauge. Existing KPI carousel geometry, navigation, authentication,
permissions, and financial write workflows were retained.

All new chart colors use the existing centralized accent/material tokens.
There are no new packages, endpoints, polling intervals, WebGL renderers,
backdrop filters, chart animations, or schema changes. New CSS is private to the
dashboard financial components.

## Financial definitions and limitations

- Collections are dated, applied cash only. Invoice statuses, write-offs,
  reserves, and funded invoice face amounts are not assumed cash receipts.
- The development database has no cash applications/payment application lines.
  The six zero collections months therefore reflect missing posted cash history,
  not evidence of a successful payment. Four closed-status invoices lack posted
  cash records. The interface explains this instead of drawing six misleading
  empty bars. No history was backfilled or inferred; production was not queried.
- Invoiced volume uses invoice date, falling back to creation date, excluding
  drafts/rejections. It is not the same cohort as cash by payment date; their
  ratio is not presented as a collection rate or outstanding balance.
- Portfolio and aging share the same positive, open funded/held receivables,
  excluding charged-back balances. Applied payments and recorded write-offs
  reduce balances. Aging uses America/Denver funding calendar days, including
  daylight-saving boundaries, not invoice creation dates.
- Paid-advance outflow uses the recorded net payout and a completed
  advance-payment timestamp/status. Pending and future-dated payouts are
  excluded. Net receivable cash flow is applied collections minus those paid net
  advances, **not** a treasury balance or a comprehensive company cash-flow statement.
- Monthly history covers six UTC months, including the current partial month.
  Comparisons use the last complete month versus the prior complete month.
  A zero/nonpositive prior baseline produces no fabricated percentage.
- **Remaining dependency:** authoritative firm-capital capacity and deployed
  capital data are not configured. The gauge is implemented but explicitly
  unavailable. Carrier/broker limits and funded AR are not substituted.
  Missing/zero/nonfinite/inconsistent inputs stay unavailable; verified
  utilization above 100% is not falsely displayed as 100%.

The existing authenticated financial endpoint still performs one aggregate
query, with bounded chart projections and unchanged server-derived employee
scope. No customer or browser-selected scope was added.

## Verification

- Full isolated regression suite: **811 passed; 0 failed; 0 skipped**.
- TypeScript: `npm run check -- --pretty false` passed.
- Production build: `npm run build` passed.
- PostgreSQL fixtures verified partial cash, write-offs versus cash, future
  exclusions, paid versus pending advances, closed legacy statuses, cross-staff
  isolation, receivable/aging reconciliation, and Denver daylight-saving aging.
- Browser checks verified desktop 1440px, tablet 820px, and phone 390px layouts;
  six panels; unchanged carousel card dimensions; and no page-level horizontal
  overflow. Mobile comparison values wrap rather than overlap.
- Actual pointer interaction verified full-currency collections, area/cash-flow
  tooltips, and the portfolio tooltip's amount **and percentage**.
- Browser boundary checks verified 125% utilization, zero capacity, and an
  inconsistent capacity/deployed/percentage combination.
- All four accent variants and explicit empty states were captured. Fresh
  development and compiled production UI sessions reported no runtime exceptions.
- The running application was restarted once after the implementation batch.
  The public login still rendered; no authentication bypass was added.

Screenshots/interaction fixtures use a fictional authenticated staff session and
fictional financial aggregates. They do not claim to be live financial results.
Actual development financial aggregates were separately checked read-only.
Real-account login and physical-device GPU performance were not exercised.

## Controlled production-build rendering comparison

Baseline: checkpoint `58507eb`, captured before replacing its compiled output.
Same Chromium binary, host, 1440×1000 viewport, six-month numeric fixture,
existing carousel behavior, 1-second initial settle, and 30 warm-up frames
preceded each 180-frame run. Three runs exercised scrolling, carousel movement,
and chart mouse movement. No builds or test suites ran concurrently with
the measured loops.

| Measurement | Before | After |
|---|---:|---:|
| Financial panels | 3 | 6 |
| Mean FPS across runs | 59.67 | 59.89 |
| Median frame interval, each run | 16.7 ms | 16.7 ms |
| P95 interval, worst run | 16.8 ms | 16.8 ms |
| First run long tasks, including warm-up | 2 | 3 |
| Subsequent run long tasks | 0 / 0 | 0 / 0 |
| Backdrop-filter descendants | 0 | 0 |
| Complete overview height | 768 px | 1053 px |

No steady-state frame-time regression was observed. The small FPS difference
should not be interpreted as a proven speed improvement. Initial warm-up had
one additional long task; these short synthetic desktop runs do not certify
cold navigation, physical-device performance, or every browser/GPU.

The larger total section contains twice as many panels plus explicit period
totals/comparisons; individual plots are compact and the aging panel no longer
adds a separate invoice-count row beneath each bar. No global dashboard surface
or operational page redesign was made.

### Reproduction

Use the corresponding compiled comparison revision for each phase:

```sh
npm run build
node scripts/access-production-preview.mjs dist/public 8419
node scripts/verify-dashboard-financial.mjs before
# After serving the implementation build on the same port:
node scripts/verify-dashboard-financial.mjs after
```

The script writes ignored JSON measurements/screenshots beneath
`generated-artifacts/dashboard-financial/`. It intercepts API traffic with
fictional fixtures and never sends live communications. `after --screenshots-only`
refreshes visual/interaction checks while retaining existing measurements; it
was used after a phone-only comparison-row wrapping adjustment.

Keep raw performance output and generated images out of Git. Stop the temporary
static server and remove only its temporary port mapping when finished.
