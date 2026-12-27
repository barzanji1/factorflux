---
name: Carrier load eligibility
description: Which data decides a carrier's load types and eligible brokers, and why carrier screens say "Load".
---
- A carrier's permitted load types are the company record's cargo type plus its active carrier categories. Most live carriers have only the category, so reading the company field alone locks them out.
- Brokers have no load-type column; the staff-managed broker categories are the only eligibility source. Uncategorised brokers are intentionally not selectable.
- **Why:** inferring eligibility from anything else would invent authorization.
- **How to apply:** every carrier submission path (current and legacy portal) must enforce both on the server.
- Carrier-facing wording is "Load" identified by the carrier's load number; staff screens, APIs and tables keep invoice/submission names.
