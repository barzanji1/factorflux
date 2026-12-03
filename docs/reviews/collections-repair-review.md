# Collections constraint repair — review package

**Prepared only. No production SQL was executed, no backup was created, no worker
was paused, no application code was changed or published, and no production
records or constraints were modified by this request.**

## Files

- Proposed SQL: `docs/reviews/collections-repair.review.sql`
- Disposable-database tests: `scripts/collections-repair-review.test.ts`
- Existing schema reference: `migrations/0040_broker_collections.sql`
- Incident context: `docs/production-incident-phase2-2026-12-03.md`

The proposed script lives outside the migrations directory and is not imported
by application startup, build, or deployment code.

## Exact proposed scope

These are the **saved Phase 2 audit counts**, not a fresh production assessment:

| Table | Snapshot rows | Retained unique full rows | Redundant copies removed |
|---|---:|---:|---:|
| `broker_collection_events` | 70 | 35 | 35 |
| `broker_collection_states` | 12 | 6 | 6 |
| `broker_collection_settings` | 2 | 1 | 1 |
| **Total** | **84** | **42** | **42** |

Restore only these schema objects:

1. `broker_collection_events_pkey PRIMARY KEY(id)`.
2. `broker_collection_states_pkey PRIMARY KEY(invoice_id)`.
3. `broker_collection_settings_pkey PRIMARY KEY(id)`.
4. `broker_collection_event_step_unique UNIQUE INDEX(invoice_id,generation,step)`.

The event-step index is required by the current collection-event upsert. The
state key makes enrollment conflict-safe, and the singleton key protects
collections settings. This is not a repair of all 19 affected tables.

## What the script refuses to do

- No invoices, payments, users, messages, notification records, or ledger writes.
- No changes to mode, enabled/paused flags, attempts, due dates, timestamps,
  recipients, provider IDs, errors, generations, or genuine event identities.
- No merging differing row versions. The same ID with a different value aborts.
- No merging different event IDs that share a step.
- No sequence resets or calls to `nextval`/`setval`; an unsafe sequence aborts.
- No missing foreign-key installation, column/type changes, trigger changes,
  blanket schema push, `TRUNCATE`, or silent `IF NOT EXISTS` skips.
- No permanent backup tables, new functions, or new triggers.

The physical `ctid` tie-breaker chooses a survivor **only after** all fields of
each duplicate copy compare equal. Transaction-local canonical snapshots are
compared in both directions after repair, including multiplicity, so exactly
one of every original logical record must survive unchanged.

## Fail-closed protections

- Starts a transaction and rejects execution unless an explicit session
  acknowledgement is supplied. That flag is merely an accident guard:
  **it is not proof of approval, backup availability, or worker quiescence.**
- Also requires the current worker's transaction-scoped advisory lock to be
  available. Older releases and other writer paths are not covered by that lock.
- Locks only the three named tables, with `NOWAIT` instead of queuing behind
  readers/writers.
- Verifies regular nonpartitioned relations, expected columns, absence of RLS,
  custom triggers, rewrite rules, inheritance, incoming references and existing
  primary keys/index-name collisions.
- Verifies the three existing, validated parent foreign keys and checks orphans.
- Requires the exact reviewed row/key/canonical counts. Any drift requires a new
  audit/review; 42 is not an open-ended deletion allowance.
- Checks the event ID default/owned sequence, positive unit increment, no cycling,
  cache size one, and an observed next value above existing IDs. It never changes
  sequence state.
- Enforces exact deletion counts, full-record preservation, resulting row
  counts, all three keys and the exact valid/ready unfiltered unique-index shape.
- Uses a two-second lock timeout, five-second statement timeout, ten-second
  idle-transaction timeout and a final ten-second transaction-budget check.

**The distributed script ends in `ROLLBACK`, not `COMMIT`.**
Even a rollback rehearsal is not read-only: it takes locks and performs
transactional writes/DDL. It must not be run on production under the preparation
approval. Changing the final statement is a separate, explicitly approved action.
An error must be followed immediately by rollback/connection close; never leave
an aborted transaction open while investigating.

## Required operational review before any production execution

1. Obtain separate approval for this exact scope and freshly verify the Railway
   recovery point, recency, retention and restore availability. Record any
   accepted recovery limitations; do not call an untested restore point
   “restore-tested.” No new backup is authorized by preparing this package.
2. Confirm database identity and refresh the read-only audit. Verify counts,
   row-version equality, keys, dependencies and sequence state still match.
3. Identify every Replit/Railway release that writes these tables. Pause and
   drain **all** relevant schedulers and manual/other write entry points, including
   collections updates reached through existing financial/confirmation workflows.
   Coordinate a brief maintenance window without weakening authentication or
   bypassing financial checks. A table lock alone is not sufficient.
4. Inspect uncertain live delivery attempts. Current code can obtain provider
   acceptance before the event upsert fails. This proves a recovery risk, **not
   that duplicate mail actually occurred**. A database rollback does not retract
   an accepted email. Do not assume an idempotency key prevents resends forever.
5. Review the exact SQL and decide whether a separately authorized transactional
   rehearsal or execution is appropriate. Keep workers paused through validation;
   use one connection and an external watchdog that cancels/closes it on timeout.
6. Commit only if the entire validation set passes under that later authorization.
   Any failure means rollback; do not loosen checks or broaden the deletion set.
7. Do not automatically resume live collection sends after restoring the keys.
   Reconcile uncertain provider acceptances using the existing supported workflow,
   verify scheduler ownership and due actions, then explicitly authorize resumption.
   Email/financial-state corrections would need their own approved scope.
8. Verify production collection/API errors, timing and integrity across multiple
   polling cycles. The broader P0 incident remains open until production acceptance
   criteria and the separate legacy-flash investigation are satisfied.

## Local verification

The test creates a new PostgreSQL instance bound to `127.0.0.1`, using a generated
local port and fictional fixture data. It does not read an application database
URL, start the application or contact Railway or an email/storage provider.
It shuts down and removes its disposable cluster afterward.

Run:

```sh
npx tsx --test --test-concurrency=1 scripts/collections-repair-review.test.ts
```

Result: **16 tests passed, zero failed**, on disposable PostgreSQL **16.10**.
The test file also passed a strict, standalone TypeScript check. Production
PostgreSQL 18 execution was not attempted; local success is not production
authorization or a substitute for the fresh metadata checks.

Cases cover the default guard; rollback-only rehearsal; a **local-only** commit
variant with full-record/parent/sequence preservation and working conflict
targets; differing counters/provider IDs/settings; distinct events sharing a
step; stale counts; null identities; lagging sequence; unexpected triggers/FK
or column changes; an already repaired key; table-lock contention; and an active
worker advisory lock.

No production performance or post-repair success is claimed by these local tests.
