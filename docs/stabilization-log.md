# FactorFlux stabilization log

## Scope and phase gates

Source brief: `attached_assets/Pasted-FactorFlux-Stabilization-No-New-Features-The-app-has-cr_1796321340573.txt`.
Proceed strictly in order. No frontend, CSS, components, navigation, new features,
endpoints, permanent database tables, column-type changes or business-logic changes.
Every phase requires actual production verification before the next starts.
Mutation-capable tests remain isolated; production checks do not create financial
test records. Publishing requires the workspace Publish action.

| Phase | Status |
|---|---|
| 1. Collections repair | Closed by user; collections resumed; two email outcomes assigned to external manual review |
| 2. Missing primary keys | Complete: 16 per-table repairs committed; all original 19 tables verified keyed on production |
| 3. Backend performance | Prepared and verified locally; production baseline recorded; awaiting Publish and post-release latency verification |
| 4. Test cleanup | Not started; full suite must reach zero failures |

Existing migration `0064_chat_membership_key.sql` is retained. This stabilization
used `0065`–`0083`; the next unused number is `0084`. Do not overwrite history.
The original 19 missing-PK tables include the three collections tables. After
Phase 1, re-audit those 19 and repair only the remaining affected tables, each
in its own transaction/migration.

## December 3, 2026 — Historical preflight, before the 18:51 UTC repair

- Code baseline: `361be6b`; public successful Replit build remains `bc8ba919`,
  commit `64b67e0f`. Older Railway app revision: `173000838`.
- Compared the actual `brokerCollections.ts` Git objects from both deployed
  commits: identical (`1377345127c02b650180602d444d96182d84374a`).
  Both acquire advisory key `82651074` before live processing, lock/read the
  shared settings row, and skip sends when `enabled=false`.
- At 18:25:51 UTC, actual Railway read-only queries reconfirmed:
  events 70 rows / 35 identities / 35 full-row versions; states 12 / 6 / 6;
  settings 2 / 1 / 1. The proposed removal count remains exactly 42 identical
  physical copies. No canonical values were merged.
- Settings are enabled/live; all six unique state records are live RPS, unpaused.
- At 18:27:32 UTC, the owned event sequence was present, unit-increment,
  cache-one, noncycling, with observed next value above existing IDs.
  No sequence was advanced or reset.
- At 18:32:45 UTC, durable email records for the affected invoices contained
  three uncertain attempts (two RPS, one VP), including one `sending` state.
  All seven previously recorded `sent` event identities have matching durable
  email-log receipts. These are not proof that all uncertain provider outcomes
  are reconciled. Historical delivered-status counts were not interpreted as
  new sends or new duplicate-email evidence.
- The Resend connector denied `GET /emails` with HTTP 401
  `restricted_api_key`; it can send but cannot perform the required provider
  read. It cannot be reauthorized in place through the available reconnect flow.
  No email was sent, retried, cancelled or edited by this investigation.
- Railway's agent freshly reconfirmed retained backup
  `pre-chat_members-dedup`, created 16:14:34 UTC, kept until deleted.
  Its API exposes no completion/restore-readiness fields. The read-only browser
  check reached a logged-out Railway dashboard, so current UI restore
  availability is not yet independently verified. No fresh backup or restore
  was created.

Evidence: `generated-artifacts/stabilization/phase1-preflight.json`,
`phase1-sequence-check.json`, `phase1-email-preflight.json`, and
`generated-artifacts/backend-incident/stabilization-phase1-telemetry.md`.

## Applied change: 0065 — reversible collections pause

`migrations/0065_collections_stabilization_pause.sql` changes only the shared
`enabled` field from true to false on the two identical settings copies.
It does not deduplicate anything or change timestamps, mode, actor, messages,
invoices, users, payments, ledger entries or sequences.

It requires an explicit operator acknowledgement, acquires the same
transaction advisory key as both verified deployed workers to drain conforming
in-flight processing, validates the reviewed duplicate pair and absence of
unexpected side effects, and verifies every other settings field is unchanged.
Short timeouts and a nonqueuing table lock make contention fail closed.
Failure means rollback, not a broader update.

**Committed at 18:51:05.346 UTC, 33 ms.** Fresh production reads confirm the
shared settings flag is false and the worker lock is available. Both verified
deployed worker revisions honor this same database control. This drains their
database send transactions and blocks new live processing; it does not cancel
emails a provider may already have accepted. The pause remains in place.

### Verification of the prepared pause

The disposable local PostgreSQL suite passed **19/19 tests**, zero failures,
including missing-authorization rejection, refusal to pause while a worker
holds the send lock, and repair rejection when automation is enabled.
A successful pause preserves every other
settings value, all fixture parent/event/state records, all keys, the event
index and the sequence. The original repair's rollback, canonical-preservation,
conflict, metadata, sequence and contention tests remain passing.

This is not the full application test suite and does not satisfy later phases.
Evidence: `generated-artifacts/stabilization/phase1-sql-tests.log`.

The user completed Railway sign-in. A fresh read-only Backups-page observation
confirmed the retained `pre-chat_members-dedup` entry, exact creation timestamp
`2026-12-03T16:14:34.083Z`, 1.17 GB size and enabled Restore action. The UI does
not display its ID or a separate completion status; name/time match the
provider's ID-bearing inventory. This is the previously accepted recovery
point, currently available, **not a restore test**. Screenshot evidence:
`stabilization-recovery-ui` screenshot `7ymsi4`.
No backup, restore, deployment, service shutdown or automatic resumption occurred.

## Applied change: 0066 — bounded collections integrity repair

**Committed at 18:51:05.423 UTC, 53 ms.**
`migrations/0066_collections_integrity_repair.sql` retains the already-reviewed
SQL body, with an additional globally-disabled assertion under the exclusive
table locks and the now-authorized COMMIT. The distributable review SQL remains
rollback-only. An exact-body test prevents unreviewed differences.

| Table | Before | After | Identical copies removed |
|---|---:|---:|---:|
| `broker_collection_events` | 70 | 35 | 35 |
| `broker_collection_states` | 12 | 6 | 6 |
| `broker_collection_settings` | 2 | 1 | 1 |
| **Total** | **84** | **42** | **42** |

Restored and verified:
- `broker_collection_events_pkey(id)`
- `broker_collection_states_pkey(invoice_id)`
- `broker_collection_settings_pkey(id)`
- Valid/ready unique index
  `broker_collection_event_step_unique(invoice_id,generation,step)`

Full canonical JSONB sets were checked in both directions **before COMMIT**.
Every canonical event/state/settings value was retained relative to the
authorized paused baseline; the only separate operational field change was
`settings.enabled: true → false`. No counters, timestamps, mode, event history
or receipt IDs were merged or rewritten.

Post-COMMIT production reads reconfirmed 35/6/1 identities and full-row versions,
all three validated keys, the exact valid/ready unique index, `enabled=false`,
the shared worker mutex available, and the event sequence unchanged.
There were no SQL writes to invoices, payments, users, messages or ledger
records, no sequence calls that advance/reset values, no permanent tables,
and no persisted functions/triggers.

Execution receipt, migration digests, count receipts and post-commit evidence:
`generated-artifacts/stabilization/phase1-execution-receipt.json`.
The local tests ran on PostgreSQL 16; production verification used actual
Railway PostgreSQL, not the development database.

## Historical Phase 1 gate — subsequently assigned to manual review by user

At 18:46:26 UTC the three flagged attempts were classified without exposing
recipients, payloads, bearer/idempotency keys or provider IDs:

| Attempt class | Matching acceptance evidence | Status |
|---|---|---|
| RPS `sending` | Same idempotency key **and** exact payload-correlation key accepted in another durable log | Positive matching evidence; no retry performed |
| RPS `failed` | Same key accepted only for a **different** payload | Unresolved; older than the safe retry window |
| VP `failed` | No matching accepted payload | Unresolved; older than the safe retry window |

A different accepted payload is not evidence that the uncertain payload was
accepted. Do not retry or change these records automatically.
Evidence: `generated-artifacts/stabilization/phase1-uncertain-classification.json`.

The API connector cannot read provider receipts. Read-only provider-UI access
requires a separate Resend sign-in. The bounded sign-in handoff timed out;
successful Resend authentication/read access has not been established. Do not
automatically reopen a timed-out handoff or treat it as permission to continue.
The user then explicitly selected secure sign-in again. That newly authorized
handoff also timed out. A subsequent read-only observation of the existing tab
confirmed `https://resend.com/login` still showed the logged-out login form
(screenshot `becm6j`); no replacement session or further handoff was opened.
No customer messages were inspected, no provider outcomes were reconciled,
and no production changes or email resumption occurred during that follow-up.
At that stop point collections were globally disabled and Phases 2–4 had not
started. The user's later explicit closure/resumption instruction below
supersedes this gate; the provider outcomes have not been represented as resolved.

## Post-repair production verification and current stop point

- Independent fresh Railway connection at **19:07:05 UTC**, nearly 16 minutes
  after COMMIT: 35 event identities, six state identities, one settings
  identity; no duplicate identities in those tables; three validated primary
  keys; event-step index still unique/valid/ready; automation still disabled.
- That snapshot showed seven database connections: this one active read-only
  verification and six idle, no lock waiters or idle-in-transaction sessions.
  This does not measure the application connection-pool queue or HTTP latency.
- Provider telemetry for **18:51:06–18:56:17 UTC** showed no new matching
  collections `ON CONFLICT`/aborted-transaction errors. No explicit disabled
  tick was logged, and the exact-window HTTP log had no requests. This does
  **not** establish that a scheduled tick ran, nor provide API percentiles.
  Evidence: `generated-artifacts/stabilization/phase1-after-telemetry.md`.
- The public production login page rendered successfully after the repair.
  Signed-in pages and complete workflows were not browser-verified in this pass.
- The changed SQL test file passed standalone strict TypeScript checking.
  The 19 SQL safety tests passed; the full application suite, full-project
  typecheck/build, production API benchmarks and later-phase verification
  remain pending rather than being represented as passed.

Latest evidence: `generated-artifacts/stabilization/phase1-final-verification.json`.
The incident remained open at that stop point. Resumption required separate
user authorization, subsequently provided below; the database repair itself
was not treated as automatic permission to resume.

## User closed Phase 1 and authorized Phase 2

The user explicitly closed Phase 1, assigned the two uncertain email outcomes
to manual verification outside this workflow, instructed immediate collections
resumption, and authorized restoring the original audit's missing primary keys.
This is a specific operational authorization, not a claim that delivery was
reconciled or that uncertain emails may be manually retried by this workflow.

### 0067 — authorized collections resume

Committed **20:02:23.483 UTC**, **33 ms**.
`migrations/0067_collections_authorized_resume.sql` verified all three restored
keys and the exact valid/ready event-step index, acquired the worker mutex,
and changed only `settings.enabled` from false to true. All other settings
values stayed unchanged. Fresh production reads confirmed enabled/live and
one settings record. No email was manually sent or retried by this operation.

Evidence: `generated-artifacts/stabilization/phase2/collections-resume-receipt.json`.
The expanded collections SQL suite passed **20/20** tests, including missing
authorization/key rejection and exact preservation of non-enabled fields.

### Phase 2 preflight and repair design

The fresh actual Railway read-only audit completed **713 scans**, zero incomplete
scans, zero detected orphaned relationships, and confirmed **16** tables still
missing primary keys. The three collections tables from the original list of
19 already have correct keys and will not be re-repaired.

The previously accepted provider recovery point remains listed, kept until
deleted, without an expiry; no newer backup is listed. Prior Phase 1 UI evidence
confirmed its Restore action. No restore test, new backup or stronger recovery
status is claimed.

Numbered changes `0068`–`0083` each target exactly one remaining table.
Run only through `scripts/run-primary-key-repairs.ts`; these manual controlled
migrations intentionally reject execution without the runner's transaction,
exclusive lock, reviewed context and temporary canonical snapshot.
They are not connected to startup, build, publishing or an API endpoint.

For each table, the shared runner rejects unexpected relation kinds, row
security, inheritance, triggers/rules, incoming references, occupied names,
conflicting values, changed deletion counts or unsafe sequence state. It uses
NOWAIT locking rather than queuing an exclusive lock, caps statement/total
maintenance time, limits working memory, and commits only after:

1. Every canonical full-row JSONB value is preserved in both directions.
2. The exact reviewed count of identical physical copies was removed.
3. The correct validated primary key and valid/ready backing index exist.
4. All other columns, types, defaults, identity definitions, constraints and
   indexes match their pre-transaction metadata.
5. Sequence state/configuration is unchanged.

`broker_confirmation_settings.id` intentionally defaults to the singleton
constant `1`, not a sequence; this existing definition is checked and retained.
`client_vault.id` uses an existing identity sequence, which is also retained.
No new foreign keys or unrelated unique constraints are included in this scope.

The new suite passed **30/30** tests, exercising every numbered migration,
the actual reviewed duplicate counts (including the two large history tables),
canonical preservation, duplicate rejection, safe reruns, and rollback on
conflicting data, unexpected metadata, lock contention or injected corruption.
Evidence: `generated-artifacts/stabilization/phase2/primary-key-tests.log`.
### Phase 2 production commits and final verification

All **16** remaining repairs committed independently between
**20:15:43.032 and 20:15:58.953 UTC**. Every transaction passed its full
canonical, metadata, key/index and sequence validations before COMMIT.
Exactly **133,997 redundant physical copies** were removed; no canonical
record was discarded or merged. New legitimate rows accumulated since the
earlier audit were retained, rather than forcing the tables back to old totals.

| Migration | Table | Before | After | Redundant copies | Elapsed ms |
|---|---|---:|---:|---:|---:|
| 0068 | activities | 158 | 79 | 79 | 646 |
| 0069 | ai_chat_logs | 2 | 1 | 1 | 615 |
| 0070 | broker_authority_alerts | 3,075 | 1,827 | 1,248 | 678 |
| 0071 | broker_authority_checks | 68,167 | 35,340 | 32,827 | 3,175 |
| 0072 | broker_branches | 8 | 4 | 4 | 633 |
| 0073 | broker_confirmation_settings | 2 | 1 | 1 | 551 |
| 0074 | broker_credit_scores | 208,089 | 108,411 | 99,678 | 4,389 |
| 0075 | broker_follow_up_reminders | 16 | 8 | 8 | 648 |
| 0076 | broker_follow_up_templates | 8 | 4 | 4 | 622 |
| 0077 | broker_follow_ups | 2 | 1 | 1 | 615 |
| 0078 | chat_channels | 6 | 3 | 3 | 633 |
| 0079 | chat_messages | 14 | 7 | 7 | 636 |
| 0080 | client_email_logs | 10 | 5 | 5 | 619 |
| 0081 | client_vault | 2 | 1 | 1 | 612 |
| 0082 | compliance_integration_runs | 142 | 74 | 68 | 823 |
| 0083 | doc_extraction_jobs | 124 | 62 | 62 | 623 |

The independent post-repair Railway audit finished at **20:17:28.593 UTC**:

- **131** actual public tables audited.
- **Zero** tables without a primary key.
- All **19** originally identified tables now have their expected validated
  keys: three from Phase 1, sixteen from Phase 2.
- **Zero** duplicate groups among audited identity/declared unique keys.
- **Zero** detected orphaned relationships.
- **711** read-only verification scans; **zero** incomplete scans.
- Previously repaired chat memberships remained **14 rows / 14 real pairs**
  with their correct composite primary key.

Fresh runtime read at **20:18:46 UTC** reconfirmed collections enabled/live,
one settings row, and zero database lock waiters. Existing schedulers use their
normal cadence; no forced email batch was invoked. That snapshot had one active
verification connection, five idle connections, and one idle-in-transaction
connection; it is not a connection-pool congestion benchmark.

No application source, frontend/CSS, financial calculations, column types,
defaults, sequence values, foreign keys or unrelated unique constraints were
changed. Chat/message tables lost only identical copies, not genuine history.
No release was published.

### Remaining scope and verification limits

The **88** previously recorded non-primary-key drift entries are unchanged:
61 missing declared foreign keys, 17 missing named indexes, three missing
declared unique constraints, six extra columns and one extra table.
Named-index drift does not necessarily mean equivalent index coverage is
absent. These were not silently changed under primary-key-only authorization.

The **30/30** new repair tests and **20/20** collections SQL tests passed.
Strict TypeScript checking of the changed repair tools/tests and whitespace
checks passed. Tests used disposable local PostgreSQL; final integrity checks
used the actual Railway production database.
The full application test suite and production API latency measurements have
not been represented as passing: Phases 3 and 4 remain pending.

The public production login page rendered after all repairs. Signed-in
production pages were not browser-verified. The development Preview workflow
was already failed before the key repair; one restart briefly served requests
but it failed again. Its logs contain React hook/Fragment metadata warnings,
without an established process-exit cause. No frontend changes or repeated
restarts were used to mask that separate issue.

Validation failure before a per-table COMMIT rolls that table back. All actual
commits passed. Any future rollback/recovery must be separately reviewed; do
not automatically drop the restored keys, reintroduce duplicates or restore
an older whole-database backup over newer legitimate financial records.

Evidence under `generated-artifacts/stabilization/phase2/`:
- `before/integrity-audit.json` and `after/integrity-audit.json`
- Individual numbered migration receipts and `repair-receipts.json`
- `sequence-preflight.json` and `final-verification-summary.json`
- `final-runtime-state.json`, `primary-key-tests.log`, `resume-sql-tests.log`

**Phase 2 is complete for the authorized primary-key scope. The broader
production incident is not declared resolved.**

## Phase 3 — Backend performance release preparation

Phase 2 was explicitly closed by the user. Phase 3 authorization covers the
prepared FMCSA SQL-side latest-row queries, set-based chat reads,
request-scoped authorization reuse and API/SQL/pool timing. No frontend changes,
additional production data repairs or schema changes are included.

### Release inventory

- `server/services/authorityLatest.ts` is used by
  `storage.getLatestAuthorityChecks()`. PostgreSQL selects one complete latest
  row per entity, ordered by timestamp and ID; the existing response contract
  and broker/carrier normalization remain intact.
- `server/services/chatChannelReads.ts` supplies both channel and unread routes.
  Member lists and unread counts are set-based. Private-channel eligibility,
  visible-message filtering, acknowledgement timestamps and profile images are
  preserved.
- `server/middleware/requirePermission.ts` shares current-account reads within
  one HTTP request. It does not cache accounts or roles across requests:
  suspension, deactivation, current role and explicit grants are still checked.
- `server/performance.ts` is registered before sessions in `server/index.ts`
  and attached to the existing PostgreSQL pool in `server/db.ts`.
  `[PERF]` records API elapsed time, status, SQL count/time, pool wait and slow
  query count. `[SQL SLOW]` flags queries over 500 ms. Callback, promise and
  transaction-client query forms retain their behavior.
  SQL bind values, string literals, comments and response records are not logged.
- Existing guarded channel enrollment and Service Tickets schema-error
  handling are also present in the already-prepared backend diff.
  The optional chat maintenance gate remains disabled.

At the Phase 3 preflight, compared with served source baseline `64b67e0f`, the prepared application diff
is limited to 17 backend source/test files (530 insertions, 60 deletions).
There are **no client, shared-schema, package or lockfile differences** from
that baseline. This phase changed only the diagnostic benchmark's output
selection and this log, not frontend source or application behavior.
The ordinary build does not apply SQL migrations to the external database.

### Verification before publishing

- `npm run check`: passed.
- `npm run build`: passed, including the existing navigation-build check.
  Existing chunk-size/static-versus-dynamic-import warnings are not build errors.
- Six focused regression files: **23/23 passed**, using disposable PostgreSQL
  and no real provider credentials.
- Full-suite failure cleanup remains Phase 4; this is not an all-green
  full-application-suite claim.

Fresh read-only Railway query comparison at **20:41:12 UTC**:

| Read | Current algorithm | Prepared algorithm | Verification |
|---|---|---|---|
| Broker authority history | 35,340 rows; 45,738,890 decoded bytes; 559 ms | 2,648 rows; 5,652,121 bytes; 144 ms | Same latest IDs and timestamps |
| Carrier authority history | 0 rows; 23 ms | 0 rows; 24 ms | Empty-data equivalence only; not a populated-carrier performance benchmark |
| Chat channel reads | 7 statements for 3 channels | 1 statement; 25 ms | Same authorized channel IDs |

These are database read comparisons against actual production data, **not**
post-release HTTP measurements. The original larger history benchmark preceded
Phase 2 deduplication; its 84.9 MB input is not the current baseline.

### Authenticated live HTTP baseline

Normal staff authentication against the verified `https://factorflux.co`
origin succeeded in **587 ms**. Eighteen GET probes, three per endpoint,
all returned HTTP 200. The first sample per endpoint is excluded from the
warm range below. Elapsed time includes the full response body.

| API route | Two warm samples, ms | Within 2,000 ms |
|---|---:|---|
| `/api/service-tickets` | 692–708 | Yes |
| `/api/invoices?limit=50&page=1` | 807–916 | Yes |
| `/api/documents?limit=50&page=1` | 1,202–1,223 | Yes |
| `/api/authority-checks/latest` | **2,622–2,852** | **No** |
| `/api/authority-alerts` | 943–1,218 | Yes |
| `/api/chat/channels` | 1,181–1,326 | Yes |

This is a small serial baseline, not a tail-latency or concurrent-load claim.
No business records were created for the probes. Cookies and API response
records were not persisted.

The read-only production investigation confirmed the successful Replit serving
build remains `bc8ba919-3e7e-4bb6-8487-1c5391b2ce17`, predating the prepared
middleware. The separate Railway application still runs its older
`a6f50c8d-37d7-4926-947d-059a1077856f` deployment. Their telemetry must not be
combined. Earlier low resource utilization did not establish authenticated
API performance; the fresh probes above provide that baseline.

### Controlled publishing, validation and rollback

1. Publish the prepared Replit application through the workspace Publish action.
   The agent has not published it. Do not run a schema push, replay the
   guarded repair migrations or alter scheduler ownership.
2. Record the new successful deployment ID/source revision. Frontend assets
   may be unchanged in this backend-only release; identical asset hashes do
   not prove the backend stayed old or was updated.
3. Repeat the same authenticated probes, then cover the other major page APIs
   and nested reads. Capture cold separately from repeated warm responses,
   statuses, full-body latency and response sizes. Require every measured
   warm response to complete within **2,000 ms**; a short sample is not proof
   that every API under every load meets the target.
4. Correlate fresh `[PERF]`, `[SQL SLOW]` and pool-wait logs from that exact
   revision. Observe ordinary polling plus bounded concurrent reads.
   Investigate any remaining breach from its measured query/queue breakdown;
   do not change financial calculations or permissions to improve timings.
5. Verify collections and other workers retain their existing shared guards,
   the repaired keys stay intact, and error rates do not regress.
6. If release-related errors, permission differences or material performance
   regressions occur, stop the rollout and restore the previous application
   revision through an approved publishing action. Retain the repaired keys
   and all legitimate production records. Do not restore an old database or
   reintroduce duplicate copies as an application rollback.

Evidence:
- `generated-artifacts/stabilization/phase3-typecheck.log`
- `generated-artifacts/stabilization/phase3-build.log`
- `generated-artifacts/backend-incident/phase3-focused.log`
- `generated-artifacts/stabilization/phase3/prepublish/query-benchmark.json`
- `generated-artifacts/stabilization/phase3/prepublish/api-probes.json`

**Publishing and post-release production verification are still pending.
The two-second target is not yet achieved: the current warm FMCSA endpoint
still exceeds it. Phase 3 and the overall incident remain open.**

### Separately requested skeleton palette correction

After the backend preflight, the user identified the recurring light flash as
light-gray skeleton paint and explicitly requested a navy correction. Shared
page/table/chart placeholders and the generic Skeleton now use centralized
navy tokens based on `#1e3a5f`; the old transparent/tiny-line paint replacement
was removed. Navigation, loading timing, layouts, API and financial logic were
not changed. The earlier no-client-diff statement describes the preflight,
not this separately authorized palette fix.

Production build and typecheck passed. An isolated Chrome fixture rendered the
real shared components with compiled production CSS: 39 placeholders in each
theme computed to `rgb(30, 58, 95)`, retained nonzero geometry, and left the
green status indicator unchanged. This is component-level browser evidence,
not a claim that every authenticated route was separately visited.
Screenshots and results: `generated-artifacts/skeleton-palette/`.
The correction has not been published.
