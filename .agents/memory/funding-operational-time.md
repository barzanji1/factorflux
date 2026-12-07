---
name: Funding operational time
description: Why Denver funding days and cutoff countdowns need IANA-zone instant calculations.
---

Funding workspace cutoffs and daily funding activity use America/Denver, not the database server's calendar day or a fixed MST offset. Payout weekly cash charts explicitly use UTC; do not silently conflate the two periods.

**Why:** A correctly formatted Denver clock does not make wall-clock minute subtraction DST-safe. A countdown spanning the spring transition loses an hour; one spanning the autumn transition gains an hour. A UTC funding-day boundary also disagrees with staff's Denver operating day.

**How to apply:** Resolve each Denver cutoff to an actual instant before calculating elapsed minutes, use the applicable MST/MDT label, and test winter, summer, both transition days, midnight, and exact cutoff boundaries. Compare funding timestamps to Denver's business date while keeping explicitly UTC payment periods labeled.
