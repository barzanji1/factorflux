---
name: Physical service ticket workflow
description: Carrier/broker/staff service ticket rules and approved assignment and funding safeguards
---
Physical service tickets are parallel to existing support tickets and invoice submissions. Never repurpose the support-ticket table or alter invoice workflows to implement them.

Staff manage carrier-to-broker assignments. Mark Paid requires linking a matching invoice whose funding is already verified and completed; it never initiates payment.

Rejected tickets are terminal, permanently retained, and searchable. They never enter the staff processing queue or aging report, but remain in all-ticket history.

Broker edits and rejections require notes and carrier emails; approval sends no email. Reports are limited to aging and all-ticket history.

**Why:** The user explicitly required a separate physical-ticket workflow and chose staff-managed assignments and verified funded-invoice linking.

**How to apply:** Enforce ownership and transition rules server-side across all three portals; preserve originals and append-only history, and do not introduce deletion endpoints or extra financial reports.

Verification must use rollback-only database fixtures or isolated browser response fixtures, not committed test tickets that later need deletion.

**Why:** Permanent ticket retention deliberately blocks deletion, including test records. Real-S3 verification must explicitly remove its own uploaded test objects after rollback.

**How to apply:** Keep retention triggers active during tests. Distinguish real database/S3 integration evidence from browser tests using synthetic responses; never claim the latter is a live payment or email test.
