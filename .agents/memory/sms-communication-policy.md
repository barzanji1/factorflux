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

Customer SMS consent must be optional and initially unchecked during
invitation-based onboarding. Declining or withdrawing must not prevent account
services. Existing customers need their own preferences, including legacy
carrier accounts; do not weaken modern verification to support legacy access.

**Why:** The user required A2P consent infrastructure while preserving
invitation-only registration, existing authentication and role permissions.

**How to apply:** Use the user's exact operational disclosure and public policy
links, retain affirmative evidence and withdrawal history, and treat web
consent as self-reported rather than independently verified phone ownership.
Policy drafts and working consent controls are not legal or carrier approval.

Do not assume a connected Twilio handle supports message creation. The available
handle documented read-only message access and a JSON-only proxy incompatible
with Twilio's form-encoded create endpoint. Webhook signature validation also
requires the account Auth Token, not an API key secret.

**Why:** Connecting Twilio did not supply an authorized sending transport or
webhook-verification credential.

**How to apply:** Inspect the current integration contract first. Keep live
delivery off until the approved sender, environment-specific server credentials,
signature validation and financial-messaging use-case approvals are in place.

Environment configuration and staff compliance attestations must never appear
as proof of a live Twilio connection or externally approved campaign in the UI.
Keep provider verification separate from the critical profile/history request.

**Why:** Configured credentials can coexist with a pending campaign or missing
provider routing; repeated provider checks would also slow operational pages.

**How to apply:** Label configuration as reported/unverified and preserve an
explicit distinction between sending enabled, server configuration, and actual
provider verification. Do not introduce background health polling.
