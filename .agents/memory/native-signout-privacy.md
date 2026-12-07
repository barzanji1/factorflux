---
name: Native sign-out privacy
description: Why device notification cleanup must finish before customer-session revocation.
---

Unregister device push delivery while authentication is still valid, then remove
the Firebase token and saved device metadata before revoking the customer session.
Do not silently redirect as though sign-out succeeded if a required cleanup step
failed; show the error and allow a retry.

**Why:** Revoking the cookie first makes the authenticated device DELETE fail.
An unconditional redirect then hides an active device registration, risking
previous-customer notifications and token-ownership conflicts on account switch.
Failing visibly during an offline sign-out is intentional, not permission to
silently leave push delivery active while reporting success.

**How to apply:** Test ordering and each cleanup failure without physical devices,
and verify real server token deactivation plus registration by a different
account. Device qualification is additional, not a substitute for these tests.

Revocation must fence already-authenticated registration requests as well as
deactivate existing registrations. Match both the current principal and session;
an account name alone is insufficient when the same account signs in again.
Stale saved metadata from another account/session is not authority to delete
the current account's device token.

**Why:** Native permission/registration callbacks can finish after logout. A late
callback can otherwise recreate a revoked registration, while late cleanup can
delete a new session's valid registration.

**How to apply:** Keep this boundary consistent across staff, carrier and broker
devices. Test late registration and late cleanup against account switching and
same-account reauthentication without depending on physical-device testing.
