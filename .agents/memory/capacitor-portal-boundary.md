---
name: Capacitor portal scope
description: User's same-codebase mobile direction and the requirement to preserve existing staff and carrier access.
---

Use the existing React + Vite codebase with Capacitor, not Expo or a separate
project, for this carrier client portal. Keep the existing staff experience and
legacy carrier entry links functional. Do not replace the financial workflow.

**Why:** The user replaced the earlier separate-project direction with an
explicit “same app, one codebase” brief. They approved minimal backend additions
after the supplied endpoint assumptions were found not to match the actual APIs.

**How to apply:** Extend the client-facing surface without migrating the project
to a different app structure or treating carrier credentials as staff roles.
Coordinate any further API/schema additions explicitly rather than assuming
the mobile brief accurately describes existing endpoints.

Push notifications are a mandatory App Store launch requirement for staff,
carriers and brokers across the same web/Capacitor application.

**Why:** The user explicitly made reliable push an App Store launch requirement.

**How to apply:** Treat real configured-device notification qualification as a
launch gate; mocked provider tests alone do not establish App Store readiness.
