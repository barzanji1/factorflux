---
name: Client carrier access and funding
description: User-approved carrier verification and the boundary between tracking and actual payment.
---

The current unified-authentication brief supersedes public carrier self-registration: new external accounts must originate from authorized staff invitations bound to an existing company. Preserve existing accounts and company associations; do not assume there are no accounts without checking.

**Why:** The user supplied an invite-only registration requirement after the earlier verified-contact self-registration policy.

**How to apply:** Reuse existing carrier credentials behind unified login without turning carriers into staff. Permit multiple invited company representatives through explicit server-owned bindings; never authorize access using claimed company names or public MC numbers. Implementation requires the requested plan approval.

“Mark Funded” reflects funding already verified/completed in the existing financial workflow. It must not initiate payment. Reverting a tracking step must not reverse the financial transaction.

**Why:** The user explicitly said the button “reflects status, not triggers payment.”

**How to apply:** Preserve the existing financial approval, payout and settlement workflow; never use a manually edited submission status as evidence of actual payment.

Prospective carriers and brokers may submit a public access *application*; it
never creates a credential, session or company. Only staff approval (admin, or a
manager of that company type) links or creates the company and issues the normal
invitation.

**Why:** The user later asked for self-service applications while keeping
invitation-only account creation.

**How to apply:** Keep public application responses identical for new, duplicate
and existing identities. New accounts also depend on invitation activation being
enabled in production; check it before promising end-to-end onboarding.

Schema changes ship as numbered SQL files applied explicitly before release;
the user does not want DDL executed during application startup.
