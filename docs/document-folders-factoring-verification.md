# Document folders and Factoring financial panels

## Scope and production boundary

Implemented document-folder repairs and the Factoring financial section independently of authentication and notification work. No production data was changed, no messages or notifications were sent, and nothing was deployed or pushed.

## Folder creation root cause

A bounded, read-only check of the existing Railway PostgreSQL target confirmed:

- `public.document_folders` does not exist.
- `public.document_folder_items` does not exist.
- The connection has access to the public schema; this is not merely an information-schema visibility issue.

These are the tables introduced by `0084_document_folders.sql`. The existing API attempted an insert into a missing table and reduced the database error to “Document filing could not be completed. Please retry.” Retrying could never repair the missing schema. Root creation succeeds against the development schema; the diagnostic creation was rolled back.

### Repair prepared, not applied to production

`migrations/0090_document_folder_hierarchy.sql` is additive and transactional. It creates the missing original tables/indexes when necessary and adds nullable parent-folder relationships with a restrictive self-reference. It does not alter document contents, invoice/OCR associations, file storage, or existing document membership. Original migration files were not modified.

Validated in disposable PostgreSQL against both a missing schema and an existing legacy folder schema, including repeated application and preservation of a pre-existing folder. Applied to **development only**. Production still requires explicit approval to execute this migration.

| Connection name | Classification | Application use |
| --- | --- | --- |
| `DATABASE_URL` | Replit-managed development | Preview development; production fallback only when no Railway override is configured |
| `RAILWAY_DATABASE_URL` | External | Intended production database, checked read-only through its existing public endpoint |
| `NEON_DATABASE_URL` | External | Legacy last-resort configuration, not the production verification target |

Connection errors never silently redirect queries to another database.

### Functional coverage

- Root and nested folder creation, breadcrumb navigation, renaming, and moving folders.
- Folder moves reject self/descendant destinations and excessively deep trees.
- Hierarchy mutations serialize their graph checks to prevent concurrent circular moves.
- Existing per-agent visibility and creator/manager mutation restrictions remain enforced.
- Document moves retain existing transactional membership changes; invoice rows and stored files are unchanged.
- Newly created folders are inserted into the confirmed query cache and shown first while authoritative data refreshes.
- Missing-schema and transient-storage failures now provide actionable feedback instead of an indefinite retry instruction.

Database-backed browser checks passed root creation, renaming, document filing/unfiling, nested creation, reload persistence, child renaming, moving a child to Root, desktop grids, and phone grid/list overflow checks.

## Factoring financial section

The existing operational summary, alerts, queue, filtering, selection, actions, and invoice rows stay above the new financial section. The section is memoized so queue selection/search does not recalculate unrelated charts.

| Panel | Source and meaning |
| --- | --- |
| Monthly Factoring Volume | Gross invoice face values grouped by authoritative `invoices.funded_at`; excludes future funding dates. Later collections/chargebacks do not erase historical funded volume. This is not net cash disbursed. |
| Funding vs. Collections | Monthly funded face value versus actual `payment_application_lines.applied_amount`, dated by the parent `cash_applications.payment_date`. Closed statuses and write-offs never manufacture cash. |
| Invoice Distribution | Authorized invoice counts grouped by workflow status. Donut geometry, central count, percentages, and legend use the same count denominator, not a mixture of dollars and counts. |
| Receivables Aging | Reuses existing dashboard financial calculations and the Carrier Aging Snapshot renderer. Positive open funded/held AR, net of applied cash/write-offs, excluding charged-back balances; America/Denver calendar days since funding. |
| Broker Concentration | The same open AR definition grouped by broker. Broker totals reconcile with aging before a response is returned. Larger portfolios show five named brokers plus an explicitly labeled Other group containing all remaining exposure. |
| Factoring Revenue | Explicitly unavailable. Existing assessed fee amounts, invoice volume, and payout deductions are not an approved earned-revenue booking source. No fees or zeros are fabricated. |

Monthly series cover six UTC calendar months, including the current partial month. Employees retain the existing financial ownership scope; managers/admins retain their existing wider scope. Scope cannot be selected through query parameters.

The new endpoint is `GET /api/factoring/analytics`, behind the existing factoring permission boundary and staff authentication. It returns aggregates only, uses a read-only repeatable-read transaction, and reuses the existing financial reader. The supplemental query projects only the financial columns it needs.

### Rendering and visual checks

- Existing cylinder SVG and Carrier Aging Snapshot primitives are reused.
- Static SVG gradients, borders, and restrained dimensional effects; no WebGL, blur, continuous animation, or polling.
- Central accent tokens support Arctic Teal, Rose Pink, Ember Orange, and Crimson Red.
- Financial status and aging colors remain semantic and stable across accents.
- One chart request per load, with invalidation after successful financial transitions.
- Chart errors and unavailable/empty data do not remove or block the operational queue.
- Browser checks cover a real pointer tooltip, row selection, desktop/tablet/phone overflow, all four accents, empty results, service failures, and explicit retry recovery.

## Verification evidence

- Full regression suite: **833 passed, 0 failed, 0 skipped**, across 158 files.
- TypeScript check and production build passed.
- Financial integration was rerun after narrowing the supplemental SQL projection and passed.
- A real read-only development aggregation also succeeded in 43 ms, returned six months, and reconciled broker exposure with aging. No customer figures were written into the verification report.
- Browser evidence and controlled production-frontend measurements: `generated-artifacts/folders-factoring/verification.json`.
- Before/after screenshots, all four accent examples, phone/tablet views, empty/error states, and folder screenshots are included in the generated comparison report.

The browser evidence uses clearly fictional API fixtures and isolated database fixtures, not live customer accounts. SQL integration tests separately verify actual aggregation behavior, employee isolation, future-date exclusion, write-offs, legacy closed invoices, and broker/aging reconciliation.

Performance results are local browser measurements, not production backend latency or physical-device certification. The final comparison uses three interleaved cold Chromium sessions per production build with identical fixtures, viewport, and settling rules. An earlier run overlapped the full regression suite and is retained separately as a confounded measurement rather than treated as the final result.

| Local production-frontend metric | Before | After |
| --- | ---: | ---: |
| Common queue structure visible | 835.3 ms | 713.1 ms |
| Queue row-selection response | 7.9 ms | 6.3 ms |
| Sidebar navigation | 72.5 ms | 55.4 ms |
| Operational scrolling, median frame | 16.7 ms | 16.7 ms |
| Operational scrolling, P95 frame | 16.8 ms | 16.8 ms |
| Chart scrolling, median / P95 | Not present | 16.7 / 16.8 ms |

These small samples are not statistical proof of a speed increase. Frame pacing was maintained in this controlled run. The harness began steady-state sampling at 1.38 seconds before and 4.19 seconds after, including font readiness, waiting for all chart SVGs, automation calls, and a fixed settling period. That additional below-queue initialization is reported separately rather than concealed inside the smooth-scrolling result; it is not an authentication delay or a measurement of production API speed.

## Remaining release requirements

1. Explicit approval to apply the prepared folder migration to Railway; without it, the existing production folder failure cannot be repaired by code alone.
2. An approved earned-fee recognition policy and authoritative booking source before displaying actual earned-fee revenue.
3. Production authenticated-session and physical-device checks remain separate from the local fictional-fixture browser tests.

No new task dependencies were introduced, and Tasks #113 and #133 were not requeued or changed.
