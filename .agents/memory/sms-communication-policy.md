---
name: SMS communication policy
description: Carrier/broker SMS scope, consent, confirmation and approval boundaries.
---

Carrier and broker SMS must reuse existing communications where available,
with no additional client-side background polling. Core SMS must proceed
independently of the unified push-notification work; defer only incoming-SMS
push integration. Avoid conflicting changes to shared authentication and
notification components.
Keep inbound/outbound history on the associated profile and notify authorized
staff of replies; quarantine ambiguous inbound messages rather than guessing a
company.

**Why:** The user explicitly removed the broad notification dependency while
retaining two-way SMS without duplicate services, unauthorized cross-company
associations or financial-operation interruptions.

**How to apply:** Preserve existing record-level permissions, select authorized
contacts, track consent and STOP/HELP, and isolate provider failures from
financial workflows.

Outbound SMS requires explicit confirmation. No live SMS or deployment is
authorized merely by approving development implementation.

**Why:** The user required confirmation before sending and separate explicit
approval for live delivery and deployment.

**How to apply:** Use mocked delivery for development/testing and create a fresh
checkpoint before implementation; seek explicit approval before live provider
activation or messages.
