---
name: Production missing unique indexes
description: The live database does not have every unique index the schema declares; conflict handling can silently insert duplicates.
---

Do not assume a unique index declared in the schema exists on the Railway database. Compare against `pg_indexes` in production before relying on `onConflictDoNothing` or a unique violation.

**Why:** A missing index made a scheduled job insert a new alert on every server start, while the development database had the index and looked idempotent.

**How to apply:** Any new dedupe key needs explicit DDL applied to production and verified there.
