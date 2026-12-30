# Release: aging alert guard, unique indexes, account link address

Status: **migrations applied and code released (ce5ad6e) 29 December.**
The Order and Rollback sections are historical: production is now factorflux.io on Railway only.

## What changes
| Change | Where |
|---|---|
| One aging alert per invoice and stage, enforced by a database trigger | migrations/0098 |
| Four unique indexes the live database lacks | migrations/0099 |
| Account links come from PUBLIC_APP_URL (https://factorflux.io) | server code |

The migrations need no code release, and the code needs no migration.

## Live checks (read-only, 29 December, PostgreSQL 18.7, read committed)
| Index | Rows | Duplicates |
|---|---|---|
| bulk_invoice_items(business_key) | 0 | 0 |
| carrier_portal_users(email) | 5 | 0, also none ignoring case |
| chat_channels(direct_key) | 3 (1 with a key) | 0 |
| client_email_logs(request_id) | 5 | 0 |

No name collisions or invalid indexes. Without the last index, profile email sending fails today (error 42P10).

## Order
1. Back up with pg_dump 18 and prove a restore.
2. `psql -X -v ON_ERROR_STOP=1 -f migrations/0098_invoice_aging_alert_guard.sql`
3. `psql -X -v ON_ERROR_STOP=1 -f migrations/0099_missing_unique_indexes.sql`
   Never with --single-transaction. Avoid the 03:00 UTC backup.
4. Check: trigger present, four valid indexes, alert count unchanged after a restart.
5. Code (separate approval): set PUBLIC_APP_URL=https://factorflux.io on Railway, then push to main.
6. Check: a password reset for a test address arrives with a factorflux.io link; activation still returns 503.

## Risks
- Both migrations take a 5 second lock timeout and fail without harm if the table is busy.
  An interrupted index build is cleaned up by rerunning 0099.
- The trigger skips a duplicate silently. It relies on read committed, the live setting.
  It is not part of shared/schema.ts, so a database rebuilt from the schema relies on the unique index.
- Old duplicate alerts stay and still show in the alert list.
- After 0099, writing a duplicate raises an error instead of being accepted.
  The email index is case-sensitive, as declared.
- If PUBLIC_APP_URL is missing or invalid on a host, that host sends no account links.
- Invitations will open factorflux.io, where activation stays paused until approved.
- The desktop download page button still opens factorflux.co; it is not an account link.

## Rollback
- Guard: `psql -X -v ON_ERROR_STOP=1 -f migrations/rollback/0098_invoice_aging_alert_guard.down.sql`
- Indexes: same with 0099_missing_unique_indexes.down.sql. This breaks profile email sending again.
- Code: redeploy Railway commit 7a6d3e9
  (links return to factorflux.co). The migrations can stay.
- No migration changes or deletes rows. Restore the backup only for real data damage.

## Test results (29 December)
| Test | Result |
|---|---|
| Full regression suite, 193 files | 958 of 958 pass |
| Type check and production build | Pass |
| Built server: 3 restarts, then 2 rounds of two hosts at once | No duplicates |
| Concurrent runs and a forced two-writer race | No duplicates |
| Migrations rerun, failed-build recovery, rollback | Pass |
| Invitation, reset, verification, staff welcome, installer links | factorflux.io |
| Missing, blank, http, path, malformed and workspace address | No link sent |
| Both migrations on a restored production copy | Under 20 ms each, data unchanged |

Server tests: `npm run build && TEST_FILES=scripts/test-support/release-rehearsal.ts npm test`

## Production run (29 December)
- Encrypted backup restored with all 161 tables matching by content.
- 0098 applied in 405 ms, 0099 in 446 ms (each including connection). No lock waits or deadlocks.
- 51 data fingerprints unchanged right after the migrations; 89 alerts before and after.
- Two Railway restarts: the job ran each time and added no alert. Second restart: 2 failed probes (502).
- Profile email to a test carrier sent once; repeating the request did not send again.
- The Replit published app is web-only and does not run the alert job.
