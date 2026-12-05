# Carrier UCC and corporate review workflows

## Root cause
Both Carrier Profile buttons were hardcoded to show “not available” toasts.
Onboarding review/date fields and UCC document categories existed, but no review
mutation, approval workflow, provider search, filing transport or dedicated
review history existed behind either action.

## Implemented
- Both buttons now open lazy-loaded, working review dialogs on either carrier
  route alias, without new profile-startup requests or client polling.
- Persistent UCC search/evidence reviews, lien and secured-creditor entries,
  UCC-1 preparation, and UCC-3 amendment, continuation and termination drafts.
- Corporate legal-name, jurisdiction, formation state, registration number,
  registration status and separate good-standing findings.
- Version-checked drafts, manager/admin review or approval, and separately
  recorded external submission/confirmation evidence. Approved material fields
  cannot be silently changed. Actual filing/expiration dates can be attached
  when a receipt becomes available.
- Existing carrier document upload/storage and document access restrictions
  are reused; foreign-carrier evidence IDs are rejected.
- A downloadable PDF preparation/review packet, explicitly **not** an official
  state form, submitted filing, legal opinion or good-standing certificate.
- Existing event ledger stores append-only, versioned review snapshots and
  actor attribution. No new schema or migration was required, and generic
  carrier onboarding edits cannot forge workflow approval or provider provenance.
- Existing calendar reminders provide 90-day, 30-day and expiration-date
  monitoring for evidenced liens/confirmed filings. Overdue thresholds are
  coalesced, repeated findings reuse reminders, and bulk inserts avoid one
  database round trip per lien/deadline.
- A uniquely identified predecessor's reminders are cancelled when an evidenced
  UCC-3 continuation/termination is recorded; the original audit history remains.
  Jurisdiction plus original filing number must identify it unambiguously.

Calendar dates are planning reminders based on staff-entered evidence, not
legal deadline determinations. No generic five-year expiration or automatic
continuation/termination is inferred.

## Explicit external limitations
No configured UCC/Secretary of State provider or supported catalog integration
was found. The application therefore cannot independently search, verify good
standing, retrieve official certificates or electronically submit filings.
Search/filing connectivity is visibly unavailable; the search endpoint returns
503 without fabricating a result or making an external request.

Manual records always retain manual provenance, even when supporting state
documents are reviewed. Old onboarding review fields remain unverified legacy
information. “Approved” means staff approval, not government acceptance;
“confirmed externally” means an authorized person recorded supporting evidence,
not that FactorFlux independently verified a filing.

Official NASS directories are linked for staff-directed state searches:
- https://www.nass.org/business-services/ucc-filings
- https://www.nass.org/business-services/corporate-registration

### Provider/account decisions needed
Choose an approved jurisdiction-specific state service or commercial provider
covering UCC search, filing and monitoring, plus corporate registry/certificate
retrieval as required. CSC advertises UCC search/filing/expiration monitoring;
its integration contract, API entitlement, supported jurisdictions, sandbox and
service fees must be confirmed rather than assumed.

Provider work will require approved server-side credentials, jurisdiction and
account identifiers, authorized filer identity/authority, billing limits,
provider documentation and sandbox access. No credentials are needed for the
implemented manual workflows; do not paste credentials into chat.

There is no universal national price. State search, certification and filing
fees vary; commercial service fees may be additional. As one verified example,
Colorado currently lists debtor-lien/master-list searches and search
certification as free, and amendments as $8. This is not a quote for another
state, another filing type or a commercial API.

Sources checked December 5, 2026:
- https://www.sos.state.co.us/pubs/info_center/fees/UCC.html
- https://www.cscglobal.com/service/business-administration/ucc-services

Do not enable paid searches, purchase subscriptions, change provider
configuration or submit legal filings without separate explicit approval.
Provider integration must retain sandbox-first validation, approval gates,
durable request/receipt history and safe uncertain-submission reconciliation.

## Verification
- Production build and TypeScript checks passed.
- Seven targeted legal-workflow tests cover pure validation/authorization and
  isolated PostgreSQL/HTTP workflows: unavailable provider, record/module access,
  evidence ownership, forged provenance, stale/concurrent updates, corporate
  history, PDF export, actual filing metadata, reminder batching/deduplication,
  supersession and unchanged carrier reserve balances.
- Full isolated backend regression: **767 tests passed**, zero failures.
- Six compiled-browser scenarios created and edited both review kinds across
  desktop (1440×1000), tablet (820×1180) and mobile (390×844); both carrier route
  aliases were exercised. The tests verified no legal requests before opening,
  fitting dialog bounds, strict draft payloads and zero runtime errors.
- Existing Carrier Profile theme regression: 28 scenarios passed, zero detected
  light surfaces or runtime errors. A 120-frame desktop scroll smoke sample
  measured median 16.7 ms and P95 16.8 ms; this is not production telemetry or a
  physical-device performance guarantee.

Browser tests use fictional API fixtures and the real compiled frontend.
Backend tests use disposable local PostgreSQL and isolated storage, not the
application's external database. No live provider/account verification or
real legal filing was performed.

Evidence: `generated-artifacts/carrier-legal/` and
`generated-artifacts/backend-incident/carrier-legal-complete.log`.
