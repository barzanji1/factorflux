# Customer SMS consent — implementation and release gates

## Delivered

- Optional mobile field and **initially unchecked** SMS opt-in in the existing
  invitation activation form, shared by carriers and brokers. The requested
  disclosure is displayed verbatim beside the number/checkbox.
- A valid invitation can activate without a mobile number or SMS consent. All
  public registration aliases remain closed.
- Existing customers manage their own preferences in `/portal/profile` or
  `/broker/preferences`. The legacy carrier Profile also exposes preferences
  through its existing active-account/session-version guard.
- Public anonymous routes: `/sms-consent`, `/privacy`, `/sms-terms`. They load
  without staff authentication or customer redirects. The consent page is
  informational, not an alternate enrollment form.
- Four embedded screenshots show the actual carrier/broker activation component
  before submission and its confirmation afterward. Screenshot API fixtures,
  names, numbers and accounts are fictional; no real invitation was redeemed.
- Server-owned PostgreSQL records contain customer ID and role, company/contact
  binding, normalized phone, choice, consent/withdrawal/record timestamps,
  source, exact disclosure and disclosure version. Immutable SMS events retain
  each choice; the current consent row is not the only historical evidence.
- Multiple representatives have independent account/contact bindings. Consent
  is never inherited from another representative or company.
- Authorization uses the existing carrier and broker session guards. Broker
  writes require existing CSRF validation; mutations reject cross-site origins.
  Requests cannot supply another user, company, source or timestamp.
- Outbound preparation, queue confirmation and dispatch require documented
  consent, current contact/account permissions and no phone suppression.
  Staff cannot grant self-service consent on a representative's behalf.
- Withdrawal suppresses the number across TPF SMS bindings in the environment.
  Previously queued, not-yet-claimed sends are blocked. A request already handed
  off for delivery cannot be recalled.
- A new affirmative web choice can release a previous **web withdrawal**, but
  cannot release Twilio STOP, legacy or staff-review suppressions. START releases
  the provider suppression but does not itself recreate consent.
- Signed Twilio STOP/HELP/START handling is retained. STOP revokes consent,
  HELP records a support request and never grants consent. Advanced Opt-Out at
  Twilio supplies the approved keyword acknowledgement; the app does not send a
  duplicate billable reply.
- Changed phone numbers require fresh affirmative consent. Old clients can
  still withdraw using an older disclosure version; stale positive opt-ins fail.

## Database boundary

Migration `0087_customer_sms_consent.sql` is additive. It was applied only to the
confirmed Replit-managed **development** database. No customer consent was seeded
in that database and no external/production database was changed.

| Connection variable | Classification | Production application |
| --- | --- | --- |
| `DATABASE_URL` | Replit-managed development | No |
| `RAILWAY_DATABASE_URL` | External | Yes |
| `NEON_DATABASE_URL` | External | No |

No startup DDL, database replacement, authentication redesign, FCM changes,
financial transitions or provider configuration changes were introduced.

## Verification

- Complete disposable PostgreSQL suite: **796 passed, 0 failed, 0 skipped**
  across 148 test files.
- Focused SMS, invitation and navigation checks: **39 passed**. The final
  customer-consent tests were also rerun after permitting old-version withdrawal:
  **9 passed**.
- `npm run check -- --pretty false`: passed.
- `npm run build`: passed, including existing navigation/build verification.
  Existing bundler size and dynamic-import warnings remain non-fatal.
- Real compiled Chromium UI: both activation roles and preferences at
  1100×1350, 820×1180 and 390×1100; unchecked defaults, positive opt-in,
  unchecked activation without a number, preference withdrawal, phone-change
  reset, broker CSRF headers, policy links and all four public routes passed.
  No horizontal overflow or browser exceptions; **zero provider requests**.
- UI fixtures intercept APIs before startup. They are verification scripts only,
  not application demo modes, auth bypasses or public signup endpoints.
- An unauthenticated screenshot of the running `/sms-consent` page was also
  checked independently. Protected UI was verified with fictional API fixtures,
  not a real customer's signed-in session.
- Workflow restarted and public page rendered successfully. No deployment or
  live SMS was performed.

Reproduce with `scripts/test-backend-isolated.mjs` (see `TEST_FILES` examples in
the existing SMS verification guide), `npm run check`, `npm run build`, and
`scripts/verify-customer-sms-consent.mjs` against a local compiled frontend.
Generated reports and extra screenshots are in ignored
`generated-artifacts/customer-sms-consent/` and
`generated-artifacts/backend-incident/`.

## Mandatory gates before any live release

1. Qualified legal review and approval of the public policy drafts and SMS use
   case. The user supplied the name Trucking Pros Financial, Salt Lake City,
   Utah, and the support contact shown in the policies. Technical implementation
   is not legal advice or proof of A2P approval.
2. Confirm the processor disclosures against actual production operations.
   The user reported no additional processors beyond the existing stack.
3. Separate authorization to publish the pages and apply the additive migration
   to the external production database. Nothing here publishes them.
4. Complete Twilio brand/campaign/sender and financial-use-case approvals,
   environment-specific secure credentials and canonical callback setup.
   Keep all live-delivery switches off until explicitly authorized.
5. Configure and verify Twilio Advanced Opt-Out acknowledgements. HELP must name
   Trucking Pros Financial and direct customers to
   `support@truckingprosfinancial.com`; STOP must acknowledge withdrawal.
   Do not configure/send these from development without approval.
6. Approved real-device iOS/Android and Safari testing, including account
   switching, opt-out, restart, HELP, STOP, START and queued-message withdrawal.
   This pass used Chromium and mock delivery, not real devices or carrier SMS.
7. Phone numbers are customer-entered and **not independently ownership-verified**.
   Decide whether additional ownership verification is required before live
   delivery; never represent web consent as external verification.
