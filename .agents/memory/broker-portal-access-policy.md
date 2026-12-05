---
name: Broker Portal access policy
description: User-approved matching and scope boundaries for broker self-registration.
---

The unified-authentication brief supersedes broker public self-registration: new broker accounts must originate from authorized staff invitations linked to an existing broker, supporting multiple authorized representatives. Preserve existing accounts and company links.

**Why:** The user supplied a later invite-only registration requirement, replacing the earlier verified-contact signup policy.

**How to apply:** Use staff-authorized, server-owned invitation bindings rather than claimed company names. Do not remove current binding checks until the replacement policy is implemented and tested; the user requested plan review before implementation.

Keep the broker-facing portal separate from internal staff access. Phase 1 deliberately excluded new internal dashboard views. The user has now authorized Phase 2 internal management, while explicitly requiring that Phase 1 pages/routes and the existing email confirmation flow remain unchanged.

**Why:** The user separated broker-facing delivery from internal management into two phases and repeated the isolation boundary in the Phase 2 requirements.

**How to apply:** Do not turn broker credentials into staff sessions. Extend internal management separately; preserve the existing broker-facing routes and first-response-wins behavior rather than rewriting them for staff reporting.
