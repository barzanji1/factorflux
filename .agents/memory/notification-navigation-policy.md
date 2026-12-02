---
name: Notification navigation policy
description: Direct record destinations, nonblocking acknowledgements and safe intent prefetch.
---

Notifications should open the associated record or relevant page directly,
dismiss the panel immediately and never wait for their read-status update.
Preserve full-message access separately, including administrative information
requests and messages that have no associated record.

**Why:** The user requested instant notification navigation after persistent
menus, broad queue destinations and record-page portfolio charts caused delays.

**How to apply:** Resolve known record identity before accepting legacy generic
links, preserve contextual query parameters, and never interpret an aging-alert
or chargeback identity as an invoice identity without explicit provenance.
Prefetch code and authorized record reads on pointer/focus intent, reuse their
cache identity on entry, refresh snapshots superseded by newer events, and
cancel sensitive speculation when the session ends. A forbidden speculative
read must not deny the unrelated current page; normal API authorization still
applies. Acknowledging a notification must not invalidate financial totals.
Rejection of that write must not evict unrelated authorized record caches.
