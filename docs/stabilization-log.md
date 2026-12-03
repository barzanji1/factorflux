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
| 1. Collections repair | Database repair committed/verified; live mail stays off pending two unresolved provider outcomes |
| 2. Missing primary keys | Not started; gated by complete Phase 1 verification |
| 3. Backend performance | Not started; existing prepared code remains unpublished |
| 4. Test cleanup | Not started; full suite must reach zero failures |

Existing migration `0064_chat_membership_key.sql` is retained. New changes start
at the next unused number, `0065`; do not overwrite existing history.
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

## Remaining Phase 1 gate — uncertain delivery reconciliation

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
Until reconciliation is complete **collections remain globally disabled and
Phases 2–4 have not started**.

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
**Incident remains open. Next required input: read access to Resend delivery
receipts, either through the existing connection with appropriate permissions
or a newly authorized secure sign-in. No live-mail resumption is authorized
by the successful database repair alone.**
