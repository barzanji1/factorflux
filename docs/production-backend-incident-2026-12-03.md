# FactorFlux production backend incident — investigation in progress

## Status

**Not resolved. No production rows have been repaired and no application code has been published by this investigation.**

Recovery code checkpoint: `recovery/backend-latency-2026-12-03`, pointing to `265c16d`.

The user approved a bounded membership repair, one provider-managed Railway backup,
and a brief database-level maintenance gate. Production repair still requires a
verified recovery point. The created provider backup is listed, and its matching
name/time/size is exposed in the signed-in Railway UI with an enabled Restore
control. Neither inspected tool nor UI exposes an explicit completion status.
Restoration has not been executed or tested.

## Confirmed root cause

Railway's `chat_members` table lacks the composite primary key declared by the
application schema. `INSERT ... ON CONFLICT DO NOTHING` consequently inserts
additional copies on background channel/unread polling rather than rejecting them.
The channel list joins those duplicate memberships and performs two more reads for
each joined row. Other APIs share the same application's connection pool.

- Initial snapshot: 312 memberships, only 14 distinct `(channel_id,user_id)` pairs.
- Later snapshot: 302 redundant rows; maximum 146 copies of one membership.
- Configured staff account read-only query: old join produced 596 rows, implying
  **1,193 channel-read SQL statements** (one initial read plus two per row), excluding
  session, authentication, membership enrollment, and cursor reads.
- New set-based query: **one statement, 27 ms** against production data, in a
  read-only transaction. This is **not** deployed endpoint latency.
- Also found: six channel rows represent three IDs, with no conflicting channel
  content; fourteen message rows represent seven IDs. Those records were not
  modified and remain outside the approved database repair.

The database contains eight invoice rows. The observed incident is not evidence
that an enormous invoice table needs speculative indexes or response truncation.

## Actual production browser evidence

Real HTTPS origin: `https://factorflux.io`. Normal configured staff login; no local
API proxy or authentication bypass. Evidence:

- `generated-artifacts/backend-incident/production/report.json`
- `generated-artifacts/backend-incident/sidebar/report.json`
- Associated frame-by-frame JPEGs in those directories.
- `generated-artifacts/backend-incident/production-telemetry.md`

The first run captured chat channels at 25,352 ms. The subsequent sidebar run:

| API | Maximum recorded duration |
|---|---:|
| GET /api/chat/channels | 26,983 ms |
| GET /api/chat/channels/:id/messages | 14,289 ms |
| GET /api/documents | 13,078 ms |
| GET /api/documents/stats | 12,677 ms |
| GET /api/invoices | 12,159 ms |
| GET /api/invoices/stats | 12,157 ms |
| GET /api/auth/permissions | 11,939 ms |
| GET /api/it-support/unread-count | 11,899 ms |
| GET /api/internal/notifications | 10,876 ms |
| GET /api/internal/notifications/unread-count | 10,619 ms |

Recorded destination heading frames appeared at 75–89 ms for Carriers, Invoices,
and Documents, but their API work continued approximately 8.9, 12.4, and 14.1
seconds after selection. Heading appearance is not full content readiness.

Profiling was stopped after these routes because each poll was worsening the
duplicate membership defect. Every sidebar route has **not** yet been verified.

Serial API probes without the full browser's concurrent background requests were
much faster: approximately 571–1,067 ms. This discrepancy is why serial probes and
development benchmarks alone were insufficient.

## Resource evidence and limits

Railway production Postgres snapshot:

- `max_connections`: 500; total observed connections: 15; active: 1.
- One idle transaction in the first snapshot, none in a later targeted snapshot.
- Zero lock waiters at the sampled instant.
- First connection/query: 193–237 ms; warm SELECT round trips: 21–25 ms.
- Last-hour DB CPU average 0.00546, maximum 0.01051 (provider units).
- Last-hour DB memory average 0.193 GB, maximum 0.201 GB.

These snapshots do not prove absence of historical application-pool congestion.
The default shared application pool is separate from PostgreSQL's server-wide
500-connection ceiling.

Replit production telemetry independently shows severe historical API latency,
without CPU/memory saturation. Its full time windows, percentile limitations and
top-ten aggregate table are recorded in `production-telemetry.md`. Do not treat
percentiles capped at 10 seconds as exact tail values.

## Backend changes prepared

1. API timing now starts **before session middleware**. The previous timer omitted
   database-backed session loading. `[PERF]` includes status, query counts, SQL time,
   pool wait, slow-query count and request correlation ID.
2. `pg` client timing covers promise/callback queries, including raw SQL,
   transactions and session-store queries. SQL over 500 ms is marked `SLOW`.
   Values, literal strings, function bodies, comments and error messages are not
   logged; sanitized statement shapes and SQLSTATE are retained.
3. Connection acquisition timing records pool waits separately and includes
   total/idle/waiting counters when slow.
4. Repeated authorization guards share a database lookup **within one HTTP
   request only**. Every new request still verifies account state and role.
5. Public chat enrollment first checks for missing memberships; writes occur only
   when needed and are serialized/rechecked transactionally.
6. Channel presentation is set-based, with duplicate membership grouping,
   permission-scoped direct channels, distinct member identities, latest read
   acknowledgements, and existing deleted-message visibility rules.
7. Optional `CHAT_POLLING_PAUSED=1` backend maintenance response exists, but is not
   enabled/published. The user instead selected the brief database gate.
8. Manual-only `migrations/0064_chat_membership_key.sql` contains the bounded repair.
   No build/startup hook runs it.

No frontend components, navigation, CSS, financial algorithms, routes' access
requirements, or printable documents were changed.

## Exact proposed database changes

The manual migration:

1. Opens one transaction, sets a 3-second lock timeout and 15-second statement timeout.
2. Acquires `ACCESS EXCLUSIVE` only on `public.chat_members`, temporarily queuing
   membership reads/writes; it does not disable browsers' HTTP poll timers.
3. Computes a canonical in-memory representation of every genuine membership,
   preserving `min(joined_at)` and `max(last_read_at)`.
4. Removes only redundant rows and updates retained rows to those canonical values.
5. Compares the entire resulting membership representation against the expected
   identities and acknowledgement timestamps. Any mismatch raises an exception.
6. Restores `PRIMARY KEY (channel_id,user_id)` and checks its exact columns.
7. Commits only after validation; a failure must be followed by `ROLLBACK`.

It does not write to channels, messages, users or financial tables.

## Verification completed

- Typecheck: passed.
- Production build: passed, including existing static navigation guard.
- Seventeen targeted backend tests: passed.
- The repair test creates an independent temporary local PostgreSQL instance,
  exercises duplicate consolidation and key restoration, verifies unrelated
  tables remain unchanged, repeats the migration, injects unexpected schema
  drift, and proves rollback leaves the original rows intact.
- Development workflow restarted cleanly; login screenshot remains unchanged.
- Full repository test suite has **not** been rerun for this incident.

## Separate legacy-flash investigation

The live release has matching static HTML/hashed assets across the three Replit
production domains. HTML is no-cache; hashed assets are immutable. This rules out
the tested cross-domain release mismatch, not every browser-specific cache case.

No pale legacy content was detected in sampled frames of the limited route run.
Sidebar/header DOM removals were zero. The initial diagnostic selected a
page-local `AppShell`, which was replaced once when leaving the dashboard; that is
not proof the permanent outer application shell remounted. The profiler now
targets the actual `.ff-financial-dashboard-shell`.

**The exact recurring legacy-flash source has not yet been identified.** No
frontend workaround was applied. A new full trace, backward/forward tests and
route coverage remain pending after the production load defect is contained.

## Production validation plan

After backup verification:

1. Apply the explicitly approved membership-only migration under its brief gate.
2. Record pre/post unique membership counts, timestamps and primary key metadata.
3. Repeat live Chrome sidebar/network recordings with the same normal login.
4. Compare exact endpoint times, request counts, content readiness and database
   activity. Confirm memberships remain stable during repeated polls.
5. Publish backend safeguards only through the user's normal Publish action.
6. Verify `[PERF]`/SQL/pool timing on the served revision, recheck top-ten routes,
   and address remaining independently confirmed bottlenecks.
7. Complete the legacy-frame investigation; do not declare resolution while the
   flash or material performance defects remain unexplained.
