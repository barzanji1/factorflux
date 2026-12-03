---
name: Full-suite database verification
description: Isolate stateful tests and reproduce inherited failures against a checkpoint.
---

Run the complete mutation-capable suite in disposable PostgreSQL, with database
selection overridden only for child test processes. Do not reconfigure the
application or use real staff/production records as integration fixtures.

**Why:** The suite exercises actual financial transitions and persistent
provider/outbox workflows. A tables-only Drizzle schema is also insufficient:
tests depend on migrated constraints, functions, triggers and seeded defaults.
Missing fixture infrastructure can look like application regressions.

**How to apply:** Bootstrap the isolated schema with the existing migration
objects and required fictional defaults. Compare remaining failures against the
pre-change checkpoint in the same isolated setup. Report inherited failures
plainly instead of weakening assertions, changing business logic, or claiming
that a partially passing suite is green. Stop disposable database processes
after verification.
