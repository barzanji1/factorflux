# FactorFlux production backend incident — investigation in progress

> **Historical Phase 1 report.** The canonical current status, subsequent approved
> Service Tickets migration, new integrity findings, and deployment gates are in
> [the Phase 2 report](production-incident-phase2-2026-12-03.md).
> The measurements below describe their stated historical windows; they are not
> claims that the later Service Tickets failure still persists.

## Status

**Incident not resolved. The approved production membership repair committed successfully.
No application code has been published by this investigation.**

Recovery code checkpoint: `recovery/backend-latency-2026-12-03`, pointing to `265c16d`.

The user approved a bounded membership repair, one provider-managed Railway backup,
and a brief database-level maintenance gate. The created provider backup is listed, and its matching
name/time/size is exposed in the signed-in Railway UI with an enabled Restore
control. Neither inspected tool nor UI exposes an explicit completion status.
Restoration has not been executed or tested. The user explicitly accepted this
available restore point as the recovery protection before repair proceeded.

Backup: `8fc3c9d0-618c-4bfa-875c-f3f26694f067`, named
`pre-chat_members-dedup`, created December 3 at 16:14:34 UTC, displayed as 1.17 GB.

## Production repair committed

At **2026-12-03 16:48:28.400 UTC**:

- Verified the production source was `RAILWAY_DATABASE_URL`.
- Verified the membership table had exactly the four expected columns, no null
  identity keys, and no non-internal triggers.
- Under the approved `ACCESS EXCLUSIVE` gate, **320 rows became 14 genuine
  memberships**. Only **306 redundant copies** were removed.
- Compared the complete canonical identity/join/read representation before and
  after, inside the same transaction. Every earliest join and latest read
  acknowledgement was preserved.
- Restored and verified `chat_members_pkey PRIMARY KEY (channel_id,user_id)`.
- Committed only after both data and constraint validation passed.
- The measured gate/transaction duration, including network round trips, was
  **206 ms**.

No channel, message, user or financial table was written. A subsequent production
snapshot during repeated browser polling still showed **14 rows / 14 distinct
memberships**. A final read-only check at **17:01:37 UTC**, about 13 minutes after
repair and after the browser runs, again showed 14/14, the correct primary key,
15 total server connections, zero idle transactions and zero lock waiters.

## Confirmed root cause

Railway's `chat_members` table lacked the composite primary key declared by the
application schema. `INSERT ... ON CONFLICT DO NOTHING` consequently inserted
additional copies on background channel/unread polling rather than rejecting them.
The published channel list joins memberships and performs two more reads for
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

Pre-repair profiling was stopped after these routes because each poll was
worsening the duplicate membership defect.

Serial API probes without the full browser's concurrent background requests were
much faster: approximately 571–1,067 ms. This discrepancy is why serial probes and
development benchmarks alone were insufficient.

## Actual post-repair production measurements

These are **the existing published application after the database repair only**,
not the prepared set-based backend. Chrome used the real production origin,
normal staff authentication, and the shipped production assets.

Evidence:

- `generated-artifacts/backend-incident/after-membership-repair/report.json`
- `generated-artifacts/backend-incident/after-repair-remaining/report.json`
- Timestamped frame-by-frame JPEGs alongside those reports.
- `after-repair-remaining/timeline.trace.json.gz`: 52,489 sanitized Chrome timeline
  events. Screenshots are separate JPEG captures, not embedded in this trace.

The following uses **all samples from both completed post-repair recordings**.
Maxima are not p95 values. Small sample counts are explicitly shown.

| API | Before maximum ms | After median ms | After maximum ms | After samples |
|---|---:|---:|---:|---:|
| Chat channels | 26,983 | 1,291 | 4,484 | 40 |
| Chat messages | 14,289 | 1,404 | 4,650 | 193 |
| Documents | 13,078 | 944 | 944 | 1 |
| Document statistics | 12,677 | 654 | 654 | 1 |
| Invoices | 12,159 | 922 | 4,408 | 4 |
| Invoice statistics | 12,157 | 945 | 945 | 2 |
| Auth permissions | 11,939 | 671 | 3,672 | 41 |
| IT support unread | 11,899 | 1,050 | 2,243 | 9 |
| Notifications | 10,876 | 878 | 2,451 | 27 |
| Notification unread | 10,619 | 799 | 4,047 | 28 |

The post-repair top ten by maximum response time were: chat messages 4,650 ms;
chat channels 4,484; invoices 4,408; workflow-builder statistics 4,257; workflow
configuration 4,085; notification unread 4,047; permissions 3,672; portal
submission counts 3,188; carrier portal counts 3,155; announcements 2,541.

There were **40 completed navigation journeys across 35 distinct sidebar
destinations**, including warm revisits and real browser back/forward actions.
Warm destination-heading frames were 72/104/129 ms for the final sidebar
sequence, 133 ms for browser Back and 104 ms for Forward. Associated API activity
continued for approximately 2.25–2.55 seconds; these heading measurements are
**not** full data-readiness measurements.

The detector observed zero permanent-shell/sidebar/header removals, zero
startup-loading markers and zero large pale surfaces in those sampled frames.
This does not establish that every possible legacy flash has been eliminated.

Both runs returned a service-tickets HTTP 500 (2,340 and 1,700 ms). The first
FMCSA check stopped responding to Chrome Runtime.evaluate; that route was not
counted among the 35 completed destinations. A second, focused recording
captured the FMCSA page rendered, including real authority statistics, but the
instrumented browser again became unresponsive. That run was stopped; there is
no trustworthy FMCSA completion time. It is not evidence that an API timed out.
Nested record pages and every user/permission/browser state are not exhaustively
covered.

Script transfers were at most 505 ms in these recordings, versus API delays up
to 26,983 ms before repair. This is not evidence that downloading a route chunk
was the principal cause of the 20–30-second backend incident.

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

Post-repair live snapshot: one active connection, six idle connections, eight
background server processes, no observed idle transaction or lock waiter.
The latest Railway 61-sample **overlapping one-hour** window reported CPU average
0.00870/max 0.07524 (provider units), memory average 0.1987 GB/current 0.2378 GB.
This window includes pre-repair activity; it is not a clean before/after resource
comparison.

The independent Replit telemetry follow-up for 16:49–16:55:54 UTC reported
692 requests, one 5xx, p50 596 ms, p95 1,594 ms, p99 3,530 ms; CPU average/max
2.33/4.85%, memory average/max 3.38/4.70%. Its immediately preceding comparison
window had only five requests and is not a meaningful sidebar/API baseline.
Full window/aggregation limitations are in `production-telemetry.md`.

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

## Exact database changes executed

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
- Full repository test discovery ran 125 files against a newly initialized,
  disposable local PostgreSQL instance, with external credentials removed:
  **624 tests, 571 passed, 53 failed**. This is not a green full suite.
- Failures include provider-dependent tests with credentials intentionally absent,
  fixture/default requirements and existing static UI expectations. The identical
  isolated run against the recovery checkpoint produced **613 tests, 560 passed,
  53 failed**, with the **same failure names** and no new failure names.
- Comparison evidence: `generated-artifacts/backend-incident/test-comparison.json`.
  Eleven additional tests passed in the current full run. This establishes no new
  failures in this controlled setup, not a fully green suite or production proof.
- No mutation-capable test used the Railway production database.

## Separate legacy-flash investigation

The live release has matching static HTML/hashed assets across the three Replit
production domains. HTML is no-cache; hashed assets are immutable. This rules out
the tested cross-domain release mismatch, not every browser-specific cache case.

No pale legacy content was detected in sampled frames of the completed route runs.
Sidebar/header DOM removals were zero. The initial diagnostic selected a
page-local `AppShell`, which was replaced once when leaving the dashboard; that is
not proof the permanent outer application shell remounted. The profiler now
targets the actual `.ff-financial-dashboard-shell`.

**The exact recurring legacy-flash source has not yet been identified.** No
frontend workaround was applied. A production timeline and backward/forward
captures are now available, but the claimed offending frame did not reproduce
in the completed sampled journeys. Absence in those samples is not proof of a
universal fix.

## Production validation plan

Remaining validation:

1. Retain the approved provider restore point.
2. Continue verifying stable membership uniqueness during normal traffic.
3. Investigate the FMCSA browser stall and finish nested-record checks without
   treating diagnostic instrumentation overhead as proven application latency.
4. Compare exact endpoint times, request counts, content readiness and database
   activity. Confirm memberships remain stable during repeated polls.
5. Publish backend safeguards only through the user's normal Publish action.
6. Verify `[PERF]`/SQL/pool timing on the served revision, recheck top-ten routes,
   and address remaining independently confirmed bottlenecks.
7. Complete the legacy-frame investigation; do not declare resolution while the
   flash or material performance defects remain unexplained.
