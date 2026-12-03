---
name: External database verification
description: Railway is the intended production target; avoid confusing managed, historical Neon, and external application databases.
---

The intended production database for factorflux.io is Railway PostgreSQL, not the historical Neon database.

**Why:** The user explicitly chose “Railway database” when offered restoring the existing external connection versus using Railway.

**How to apply:** Do not restore Neon to make credentials work, copy accounts, or reset passwords as a workaround. Verify the Railway target and its actual staff records, then keep application queries and session storage aligned with that target.

Railway Postgres needs a standard TCP driver; a PostgreSQL-format URL does not make Neon's WebSocket driver compatible.

**Why:** Railway runtime failures attempted `wss://postgres.railway.internal/v2` and were refused. The working tree already used `pg`, while the actual deployed source still used the Neon driver.

**How to apply:** Verify the deployed source/build as well as the workspace when checking a driver migration. Replit-hosted servers need Railway's public database endpoint; Railway-internal hostnames are only reachable inside Railway.

Verify primary/unique keys and duplicate IDs after external imports, not just column presence.

**Why:** Imported Railway tables matched the expected columns but lacked referenced unique keys and contained matching duplicate row sets. Portal foreign-key creation failed with PostgreSQL `42830`.

**How to apply:** Inspect constraints and compare full row values read-only before repairing imports. Do not drop foreign keys or choose between conflicting records to force migrations through. Removing even identical duplicate copies requires informed approval and a confirmed provider recovery point.

Do not assume `ON CONFLICT DO NOTHING` makes background writes idempotent after an import: it only works when the intended unique constraint actually exists.

**Why:** Missing chat membership keys let polling add duplicate memberships continuously. A per-membership channel query then amplified those rows into over a thousand SQL reads and delayed unrelated production APIs. Channel/message IDs also had pre-existing duplicates, so repairing memberships alone did not establish overall chat integrity.

**How to apply:** Verify actual primary/unique keys before enabling recurring inserts. Avoid writing already-present memberships, make reads set-based, and verify uniqueness against production metadata. Keep any repair bounded to approved records; do not silently extend a membership repair to messages or channels.

Database callback results may come from a separate Replit-managed database and must not be treated as proof of external application state. The existing historical Neon connection can also contain a different dataset.

**Why:** A managed-database query reported that the configured development admin was absent while the running app’s Neon database contained the account.

**How to apply:** For application-record verification, run a small project script through the existing database module and return only non-sensitive metadata. Never print connection strings, password hashes, or secret values.

Treat changing connection-variable precedence as a database-selection change, not just a driver refactor.

**Why:** The ambient managed `DATABASE_URL` and the existing explicit `NEON_DATABASE_URL` contained different account and business datasets. Prioritizing the former can make valid external staff accounts appear nonexistent.

**How to apply:** Verify the intended production target before switching precedence or copying data. Preserve the existing explicit source when only replacing a driver, and keep account queries and session storage aligned with the confirmed target.

Publish does not execute schema migrations against this external connection. Apply reviewed, authorized SQL migrations explicitly to the verified application database, using a transaction and bounded lock/statement timeouts.

**Why:** Replit’s automatic publish-time schema diff covers managed databases, not this external Neon database. Having a migration file in the repository does not mean it has been applied there.

Check the external Neon's actual server major version before choosing backup tooling; the installed Replit PostgreSQL tools can lag behind it.

**Why:** The external server was PostgreSQL 18 while the installed client was 16 and available managed toolchains stopped at 17. An older `pg_dump` refuses to dump a newer server.

**How to apply:** Use a compatible client for backups rather than assuming the workspace's default binary is sufficient. Preserve this compatibility when changing the Neon server or rebuilding deployment tools.

Never run `pg_dump` through Neon's `-pooler` hostname; use its direct endpoint for backups and other session-dependent maintenance.

**Why:** A dump against the transaction pool left an empty `search_path` on a reused backend. Tables were intact in `public`, but normal unqualified application queries failed with `42P01`, breaking login in development and production. WebSocket-only session repairs missed an affected TCP backend.

**How to apply:** Preserve pooled app connections but make maintenance connections direct. Diagnose an apparent missing table with `current_setting('search_path')` and `to_regclass('public.<table>')` before attempting schema creation or restoration. If repairing this incident, reset only affected session settings and verify both WebSocket and TCP request paths; do not reset passwords or recreate intact tables.

Legacy database constraints can be stricter than the current Drizzle insert types.

**Why:** Rollback fixtures accepted by TypeScript were rejected by existing database NOT NULL constraints that the model did not declare.

**How to apply:** Inspect actual required columns when seeding new fixture types and follow the existing validated create shape. Do not loosen database constraints merely to make fixtures pass.

PostgreSQL catalog arrays should cast identifier elements to `text` before
aggregating them for Node metadata audits.

**Why:** Catalog `name[]` results can arrive through `pg` as an unparsed string,
not a JavaScript array. Treating them as arrays can invalidate an otherwise
read-only integrity audit.

**How to apply:** Use `attname::text` inside array constructors/aggregations and
validate result types before comparing composite keys or foreign-key columns.

Historical credential verification requires an actual private comparison, not just delivery status or a correctly shaped password hash.

**Why:** Original encrypted mail can be unreadable from the workspace even while production account metadata and delivered-email records are available.

**How to apply:** Return only comparison results, never credentials or hashes. If the original payload is unavailable, explicitly distinguish what the account-creation code does from what can be proven about the historical emailed password.