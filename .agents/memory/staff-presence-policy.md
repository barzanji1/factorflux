---
name: Staff presence semantics
description: Why staff availability uses short activity leases rather than login sessions or background polling.
---

Online status means recent foreground staff activity, not simply an unexpired
login session. Background chat, notification, analytics and permission polling
must not count as human activity.

**Why:** The user explicitly required closed browsers and lost connections to
become offline automatically. FactorFlux keeps long-lived sessions and several
background pollers, so treating API traffic as activity would leave idle staff
online indefinitely and add to prior request-congestion problems.

**How to apply:** Maintain one shared authenticated-shell activity tracker and
batched presence source; indicators must not start their own polling. Keep
server-owned expiry independent of client clocks and polling traffic.

Presence is staff-facing. Identify agents by persistent staff IDs, never by
matching display names. Truly ID-less historical authors remain unmarked.

**Why:** The user asked staff to see which colleagues are logged in; a name is
not a unique or reliable identity, and external portal users are not staff.

**How to apply:** Reuse shared name/status primitives in the staff shell, keep
presence APIs staff-only, and hide indicators outside that authenticated scope.
Treat failed status reads as unavailable, not fabricated online/offline data.

Closing one tab must not forcibly mark an agent offline while another tab or
device remains active.

**Why:** Browser unload delivery is unreliable and multiple tabs share a
session. A last-tab guess or unconditional offline beacon can revoke genuine
activity from another window.

**How to apply:** Expire missing heartbeats naturally; logout removes the
current session's presence, while another active session keeps the agent online.

Browser timer dependencies must retain their Window receiver.

**Why:** The production bundle's SDK-instrumented timer rejected an injected
object as its receiver with `Illegal invocation`, although fake-timer unit
tests passed. Only a real production-built sign-in exposed the failure.

**How to apply:** Bind or wrap native browser methods when injecting them.
Keep a receiver-sensitive regression check and verify the built staff shell,
not only the login page or source-level tests.
