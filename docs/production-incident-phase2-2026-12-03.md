# FactorFlux P0 incident — Phase 2 production findings

December 3, 2026. **Incident remains open. No application code was published.**
This report supersedes conflicting interpretations of the historical Phase 1 report.
All times below are UTC. Development timings are not production endpoint timings.

## 1. Confirmed repair and recovery status

The membership repair **committed at 16:48:28.400**. It reduced 320 rows to
14 genuine channel/user pairs, removed 306 redundant copies, retained the
earliest join/latest read acknowledgement, and restored
`chat_members_pkey PRIMARY KEY(channel_id,user_id)`. Canonical data and the key
were validated before COMMIT. The measured maintenance transaction took 206 ms.
Phase 2 independently reconfirmed **14 rows, 14 pairs, correct composite key**.

The Railway backup `pre-chat_members-dedup`, created at **16:14:34.083**,
remained in the provider's retained inventory during Phase 2 verification.
Provider size: 1200 MB; UI: approximately 1.17 GB. No expiration was listed.
The previous signed-in UI exposed an enabled Restore action and matching restore
confirmation, which was cancelled. **No restore was executed or tested; neither
tool nor inspected UI supplied an explicit completed/restorable status field.**
The user explicitly accepted this available restore point before the repair.
“Backup listed with a restore action” must not be restated as “restore tested.”

Recovery code checkpoint: `recovery/backend-latency-2026-12-03` (`265c16d`).
Live Replit release verified during this investigation: successful build
`bc8ba919`, commit `64b67e0f`. Prepared query/timing safeguards are not in that release.

## 2. Read-only production integrity audit

The completed post-Service-Tickets snapshot ran **712 read-only checks** using
one repeatable-read, read-only transaction with statement timeouts and final
ROLLBACK. No audit repaired records or constraints.

| Check | Confirmed result |
|---|---|
| Tables | 131 actual, 130 declared; the extra table is a historical invoice-reference backfill log |
| Primary keys | 19 existing tables lack their declared primary key |
| Duplicate identity/key signatures | 21 signatures across those tables; zero conflicting full-row versions in the sampled duplicate groups |
| Null identity keys | None detected |
| Foreign-key relationships checked | 259 installed or schema-declared relationships; zero orphan groups detected |
| Existing constraint validation | No unvalidated installed constraints |
| Index validity | All 287 installed indexes valid and ready |
| Expected unique indexes | 17 checked, including expression/partial definitions |
| Remaining unique-index violation | 35 duplicate groups for broker collection `(invoice_id,generation,step)` |
| Incomplete/failed scans | Zero |

Tables without primary keys:

`activities`, `ai_chat_logs`, `broker_authority_alerts`, `broker_authority_checks`,
`broker_branches`, `broker_collection_events`, `broker_collection_settings`,
`broker_collection_states`, `broker_confirmation_settings`, `broker_credit_scores`,
`broker_follow_up_reminders`, `broker_follow_up_templates`, `broker_follow_ups`,
`chat_channels`, `chat_messages`, `client_email_logs`, `client_vault`,
`compliance_integration_runs`, `doc_extraction_jobs`.

Examples: 99,678 redundant ID copies in credit-score history, 32,827 in authority
history, 35 in collection events, and six in collection states. These are
snapshot counts, not permission to delete them. Full-row equality is not, by
itself, approval to repair tables that hold workflow or financial-adjacent state.

Post-migration structural comparison flagged 61 missing declared foreign keys,
19 missing/different primary keys, 18 missing **named** indexes, three missing
unique constraints (`carrier_portal_users.email`, `chat_channels.direct_key`,
`client_email_logs.request_id`), six extra columns, and one extra table.
A missing index name does not establish missing equivalent coverage, nor does
an unindexed foreign key establish a measured performance defect.
No broad index creation, constraint restoration, schema push, or deduplication
was performed. Polymorphic/application-only references are not proven by the
declared-foreign-key scan.

**Confirmed additional production defect:** collection scheduler logs contain
`ON CONFLICT` errors because the expected collection-event unique index is
absent. Installing that index without a separately approved duplicate repair
would fail. The error was observed on the older Railway app; later
revision-filtered Replit logs also show a collection error group at 17:26:54.
The database log slice contained at least 24 constraint errors and 24 subsequent
aborted-transaction errors from 17:24:07 through 17:33:38.

## 3. Service Tickets HTTP 500 — approved production fix

**Cause:** all four Service Tickets tables were absent from the actual production
database, not merely absent from a stale search path. The list handler queried
`service_tickets`; the background email poll queried the missing outbox every
30 seconds. Parent-table keys were present and verified.

After explicit approval, the existing
[`migrations/0063_service_tickets.sql`](../migrations/0063_service_tickets.sql)
was validated against disposable PostgreSQL and then applied directly to Railway.

**COMMIT: 17:19:31.090. Measured migration/validation/commit duration: 244 ms.**

Exact scope:

- Created `service_ticket_assignments`, `service_tickets`,
  `service_ticket_status_history`, `service_ticket_email_outbox`.
- Created four primary keys, two unique constraints, nine foreign keys, five
  checks, four additional explicit indexes, and the migration's serial sequences.
- Installed `retain_service_ticket_records()` and `guard_service_ticket_updates()`,
  with three workflow/retention triggers.
- Set a three-second lock timeout and 15-second statement timeout inside the
  transaction. Checked all four tables were absent beforehand and empty afterward;
  validated key/function/trigger counts before committing.
- **Existing business rows modified: zero.**

Migration SHA-256:
`8be0698ec681b50d92b2bff207cc8c24d71d646529b37ee00143d34ac07768af`.

| Actual production verification | Result |
|---|---|
| Earlier browser list requests | HTTP 500, 1,700–2,340 ms |
| Post-migration list GET | HTTP 200, 737 ms |
| Post-migration queue GET | HTTP 200, 721 ms |
| Assignment list GET | HTTP 200, 570 ms |
| Logs after migration, 17:20–17:33:56 | Zero matching email-queue unavailable errors; zero outbox missing-relation errors |

No ticket was submitted, rejected, funded, emailed, or deleted for this test.
List/read recovery and worker-error cessation are verified; **every mutating
ticket workflow has not been exercised against production**.

Functions/triggers now exist directly in Railway. Publishing application code
does not install these objects into another/restored database; the reviewed SQL
must be applied separately there. Do not drop the new tables to roll back code,
especially once genuine submissions exist.

## 4. Residual API performance — actual production evidence

### FMCSA

Chrome completed the FMCSA route: destination heading at 525 ms; observed API
activity ended around 5,002 ms. This is not a claim every visual was settled then.

| Production network request | Browser duration |
|---|---:|
| FMCSA route JavaScript chunk | 307 ms; 7,936 encoded bytes |
| `/api/authority-checks/latest` | 4,404 ms |
| `/api/authority-alerts` | 3,695 ms |
| `/api/authority-checks/integration-runs` | 3,688 ms |
| `/api/fmcsa-authority/stats` | 2,321 ms |

A separate authenticated sequential HTTP probe measured latest checks at
4,167 ms and **5,543,553 decoded bytes**. Fifteen integration runs returned
4,991,098 decoded bytes in 1,546 ms. Compressed transfer sizes conceal substantial
JSON materialization/processing. Do not silently truncate these response
contracts while their detail views depend on the complete records.

**Confirmed backend inefficiency:** `getLatestAuthorityChecks()` selected all
historical authority rows, transferred their provider payloads to Node, and only
then sorted/deduplicated them to latest-per-entity rows.

The prepared backend-only query uses PostgreSQL `DISTINCT ON` for latest rows,
retains the response shape and cross-source merge, and adds deterministic ID
tie-breaking. Same-snapshot, read-only comparison against actual production data:

| Broker/debtor authority query | Existing | Prepared |
|---|---:|---:|
| Rows transferred from DB | 68,167 | 2,648 |
| Decoded row bytes | 84,885,764 | 5,652,121 |
| Measured query + transfer | 933 ms | 177 ms |
| Latest identity/timestamp equivalence | — | Verified for every returned entity |

Carrier history was empty in this production snapshot; its query compiled and
executed, but production data does not demonstrate nonempty carrier performance.
The new queries have automated SQL-shape/contract tests.
**177 ms is a read-only SQL benchmark, not an after-deployment API measurement.**
Earlier heavy DOM/style profiling stalled; the lighter recorder completed.
Do not interpret the earlier diagnostic timeout as measured production page load.

### Chat

After the membership repair, duplicated channel IDs still make the published
join produce six rows for three authorized channel IDs. Its implementation
performs 13 channel-read statements. The prepared set-based equivalent performed
**one statement in 28 ms**, with the same authorized channel-ID set.
Authenticated published `/api/chat/channels` still took 2,861 ms in one probe.
No channel or message duplicates were repaired in Phase 2.

### Invoice detail / navigation separation

A real deployed nested record journey measured:

| Action | Destination heading |
|---|---:|
| Invoice list sidebar | 89 ms |
| Cold invoice detail | 3,355 ms |
| Internal Back to Invoices | 108 ms |
| Warm detail | 52 ms |
| Browser Back | 62 ms |
| Browser Forward | 70 ms |

On the cold detail journey, the detail JS chunk took **116 ms**; the detail API
took **3,059 ms**. Server logs independently report a later detail response at
2,762 ms. This confirms an API-bound cold visit; it does not yet identify which
individual SQL statement or pool wait accounts for all of that time.
No unrelated portfolio analytics request was observed on that detail journey.
Background chat, permissions, and unread polling continued.

### Resource utilization and remaining limits

Provider window 16:57:23–17:07:23: 180 requests, one error, aggregate p95 1.72 s,
p99 2.46 s. App CPU average/p95 1.24%/3.55%; memory 3.11%/4.55%.
Database CPU average/max 0.00639/0.02219 vCPU; memory average/max 0.195/0.238 GB.
Provider endpoint coverage was insufficient to assign those aggregate tails
to individual APIs.

Read-only database snapshots showed 17–18 connections against a maximum of 500,
one active query and no lock waiters. A later 17:33:26 sample had seven sessions;
its single idle transaction was less than one second old, waiting on the client.
**No sustained database connection exhaustion, long idle transaction, CPU or
memory saturation was proven.** This does not measure the application's local
pool queue. `pg_stat_statements` is not installed.

Prepared request/SQL/pool-wait instrumentation must be published before assigning
all residual 4–5-second tails to a particular query. Increasing pool size or
adding speculative indexes is not justified by these snapshots.

## 5. Recurring legacy flash — independently investigated, not closed

Production Chrome captured separate JPEG frames and sanitized performance traces.
The nested journey included actual record controls, internal Back, browser Back,
and Forward. Its only document-navigation event was initial `/login`.
Sampled transitions showed:

- Zero shell/sidebar/header removals.
- Zero detected large pale-surface frames.
- Zero detected startup/full-screen loading markers.
- Warm destination headings at 52–108 ms as above.

These observations **do not establish zero flashes across every route/state**.
The reported legacy frame was not reproduced; no exact offending component or
stylesheet has been identified. The lighter FMCSA recording intentionally
disabled exhaustive pale-surface scanning, so its zero counter is not evidence
that no legacy surface appeared.

No speculative frontend, navigation, theme, CSS, overlay or animation change was
made. Initial production release/asset checks did not reveal a served-version
mismatch; that is not proof every client cache is clean.

## 6. Test-failure investigation and code verification

Production was never used as a test fixture database. A disposable PostgreSQL
cluster received schema, migrated functions/triggers, and fictional defaults.
No real cloud credentials were supplied to the test child process.

The original 53 failures included missing singleton settings, a trigger loader
that failed to recognize `CREATE OR REPLACE TRIGGER`, and mocked classifier tests
without a placeholder key. Correcting fixture setup reduced failures:

| Full isolated suite | Total | Pass | Fail |
|---|---:|---:|---:|
| Previous setup | 624 | 571 | 53 |
| Current code, corrected setup | 627 | 608 | 19 |
| Pre-change recovery checkpoint, same corrected setup | 613 | 593 | 20 |

There are no newly failing test names versus the same-setup checkpoint.
This is **not a green full suite**, nor proof every inherited failing assertion
is harmless. Three new authority/schema-error tests pass; existing targeted
chat/timing safeguards remain covered.

Remaining 19 reported failures include one parent failure duplicating a failed
confirmation subtest:

- Six outdated source/asset assertions: old clock color, removed carrier modal,
  old neumorphic token string, old logo, old GIF-redaction syntax, removed launcher.
- Four cloud-storage/attachment integration failures: real S3 configuration
  intentionally absent from the isolated run.
- Two OCR tests depend on an absent uploaded PDF.
- One S3 VM fixture does not provide the newer timing-helper import.
- Two tests assume existing development/designated support identities.
- One activity-recipient count interacts with the additional fictional admin.
- Two collection/confirmation behavioral assertions still require focused
  investigation: expected dispatch count and pending-versus-sent reconciliation.
- One enclosing confirmation test fails because its child failed.

No assertions were weakened and no financial/email business logic was altered
to make tests pass.

`npm run check`: passed. `npm run build`: passed, including permanent-shell,
pre-entry-theme and absence-of-legacy-overlay build assertions.
Development workflow restarted once and served the login page successfully.
That smoke check is separate from the signed-in production Chrome recordings.

## 7. Prepared changes and controlled deployment plan

Prepared, unpublished Phase 1 safeguards: pre-session API timing; SQL shapes and
slow-query/pool-wait timing without parameter values; request-scoped permission
lookup reuse; guarded public-channel enrollment; set-based channel/member/unread
reads; optional explicit polling maintenance gate (not enabled).

New Phase 2 application changes:

- Latest authority reads deduplicate in PostgreSQL, not Node history scans.
- A missing Service Tickets schema now yields an explicit, noncached 503 with
  sanitized SQLSTATE logging rather than an opaque 500. The actual production
  recovery was the approved migration, not this fallback.
- Focused regression tests.

New diagnostics: repeatable read-only integrity audit, read-only query comparison,
credential-safe authenticated GET probes, bounded Chrome recordings with a
lightweight mode, nested/back controls, and document-navigation tracking.

Deployment gates:

1. Review the diff and known inherited test failures. Do not treat 608 passes as
   an all-green authorization. Resolve or explicitly accept the outstanding
   release-relevant behavioral failures.
2. Obtain separate approval/recovery protection for any collection-state/event
   cleanup or missing constraints. The Service Tickets approval covers none of
   those changes. Do not run a blanket schema push.
3. Confirm intended scheduler ownership across Replit and the older Railway app;
   absence of HTTP traffic in one short window does not authorize shutting it down.
4. With user authorization, publish one controlled application revision containing
   the timing/set-based backend safeguards. Record its served asset/revision IDs.
5. Repeat the same production routes under comparable traffic/data. Capture route
   p50/p95/p99, query count/slow SQL, pool wait/active/idle/waiting, background
   errors, response bytes, browser heading and data-ready times, and frame evidence.
6. Observe multiple polling cycles and a realistic concurrent-use window. Require
   stable permissions, memberships, unread cursors, financial reads and ticket
   access. Do not mark incident resolved from development or a single quiet sample.

Rollback:

- Return application traffic to the prior successful revision if new errors,
  authorization differences or material latency regressions occur.
- Leave the membership key and approved additive ticket tables intact when rolling
  back application code. Never delete newly created genuine tickets for rollback.
- An explicit maintenance gate, if later needed, must be enabled only with approval,
  limited to offending polling, and removed promptly; it is not a substitute for
  fixing constraints/queries.
- Use provider recovery only after impact review and approval; the retained
  snapshot predates subsequent legitimate production writes.

## 8. Evidence and open exit criteria

Workspace evidence:

- `generated-artifacts/backend-incident/phase2/integrity-audit.json`
- `phase2/query-benchmark.json`, `phase2/api-probes.json`, `phase2/connections.json`
- `phase2/fmcsa-light/` and `phase2/nested-navigation-retry/` frames, network logs,
  and sanitized traces
- `phase2/test-comparison.json`, `phase2-suite.log`, `phase2-baseline-suite.log`
- `phase2-telemetry.md`

All short paths above share `generated-artifacts/backend-incident/`.
Traces/frames can contain internal application content and are not public assets.

**Still open:** collection constraints and duplicated identities outside the
approved membership repair; unpublished backend safeguards; production endpoint
measurements after publishing; remaining test assertions; exact legacy-flash
source; sustained production acceptance verification.
