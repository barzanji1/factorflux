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
