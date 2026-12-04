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

Fixture infrastructure must also cover implicit side effects, not just the
arguments visibly supplied by a test. Branded emails can acquire inline logo
attachments even when the test sends only text.

**Why:** Missing object storage caused email tests to fail before reaching their
fake provider, misleadingly resembling acceptance or webhook defects. Stale
recorder injection and dependencies on real staff or deleted uploads similarly
made healthy backend behavior appear broken.

**How to apply:** Preserve assertions and audit-before-send behavior. Supply
private local provider fixtures or the supported dependency injection interface,
and create fictional staff and documents within isolated fixtures. Do not
weaken production safeguards or use live credentials to make the suite pass.

**How to apply:** Bootstrap the isolated schema with the existing migration
objects and required fictional defaults. Compare remaining failures against the
pre-change checkpoint in the same isolated setup. Report inherited failures
plainly instead of weakening assertions, changing business logic, or claiming
that a partially passing suite is green. Stop disposable database processes
after verification.
