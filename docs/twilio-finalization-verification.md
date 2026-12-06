# Two-way SMS readiness verification — December 6, 2026

## Latest credential follow-up

This section supersedes the earlier credential and provider-availability
observations below.

- The corrected Account SID and account Auth Token **authenticate successfully**
  against Twilio's direct server REST API. Account status is **active**. No send
  endpoint was called; delivery and billing remain untested.
- Twilio confirms ownership of `+13855503921`, with **SMS and MMS capabilities**.
  The application still supports text SMS only.
- The configured Messaging Service belongs to the same account and its sender pool
  contains the dedicated number. Its friendly name is still auto-generated rather
  than `FactorFlux SMS`; no rename was performed.
- The associated A2P brand status is **APPROVED**. Its non-mock campaign status is
  **IN_PROGRESS**, with category **CUSTOMER_CARE**. It is not an approved campaign
  yet. The registration has five samples and mentions funding, invoices, documents,
  support, consent, STOP and HELP. These topics indicate intended scope, not provider
  clearance or completed A2P review.
- Effective inbound routing uses the number webhook (`use_inbound_webhook_on_number`
  is true), but the number's `sms_url` is **unset**. Service inbound URL and global
  status callback are unset too. A global status URL is not required by the existing
  adapter because it supplies a specific callback per outgoing message.
- Advanced Opt-Out has **not been independently verified**. Existing campaign
  STOP/HELP text is not proof that Advanced Opt-Out is enabled. No provider
  configuration was changed.
- Saved the requested sender and independently re-confirmed production callback
  origin as non-secret workspace configuration. Explicitly kept
  `SMS_PRODUCTION_LIVE_ENABLED=false` and `SMS_PRODUCTION_WEBHOOKS_ENABLED=false`.
  These settings were not deployed or applied to a running published server.
- Corrected the read-only inspector to parse Twilio's actual campaign collection
  envelope, `compliance`, rather than the incorrect fixture key
  `us_app_to_person`. Added a provider-shape regression test and inspected brand
  approval independently of campaign review.
- Follow-up verification: **36 SMS-focused tests passed**, zero failed/skipped;
  TypeScript and production build passed. The earlier 821-test full regression
  result below predates this inspector-only correction; unrelated application
  runtime code was not changed by this follow-up.
- **Not ready for live two-way SMS testing:** campaign approval, explicit financial
  use-case clearance, Advanced Opt-Out verification, actual inbound routing, and a
  separately authorized runtime configuration/release remain outstanding.
  Shared notification-task prerequisites remain unchanged.

## Outcome

Application hardening and isolated verification are complete. **Not ready for an
authorized live test yet.** No SMS, MMS, provider configuration write, production
database write, credential rotation, push notification, push, or deployment was
performed during this verification.

The user supplied dedicated number `+13855503921` and Messaging Service name
`FactorFlux SMS`. These are intended configuration, **not verified ownership**.

## External observations

- The attached Twilio API integration is connected but its authenticated account
  GET returned HTTP 401, provider/proxy code `70004`. Reauthorization metadata says
  this is an API-key connection without an inline reconnect operation. No message
  creation was attempted.
- The integration's current contract explicitly supports message reads, not
  form-encoded message creation. FactorFlux already has a separate server-side
  form-encoded transport; it must use environment-specific server credentials.
- Workspace secret/configuration existence checks found none of the required
  `SMS_PRODUCTION_ACCOUNT_SID`, `SMS_PRODUCTION_AUTH_TOKEN`,
  `SMS_PRODUCTION_FROM`, `SMS_PRODUCTION_MESSAGING_SERVICE_SID`, or
  `SMS_PRODUCTION_CALLBACK_BASE` values. Generic `TWILIO_ACCOUNT_SID` and
  `TWILIO_AUTH_TOKEN` were absent too. This does not prove what credentials exist
  only in a separately configured published runtime.
- Consequently account authentication, number ownership, SMS/MMS capability,
  sender-pool association, A2P brand/campaign status and registered campaign samples
  could not be verified. No success or approval is inferred from the user's setup.
- Deployment metadata identifies `https://factorflux.co` as the current public
  primary URL. `/sms-consent`, `/privacy` and `/sms-terms` each returned HTTP 200
  and were visually verified anonymously with the external screenshot browser.
  Privacy Policy and SMS Terms still identify themselves as review drafts;
  accessibility is not legal approval.
- Unsigned empty-form POSTs to the deployed inbound and per-message status routes
  both returned HTTP 503. These exercised the disabled callback gate only, with no
  database writes or valid signatures. They do not prove the actual Twilio Console
  webhook settings, nor end-to-end routing/signature success.

## Implemented in this checkpoint

1. Preserve Twilio's numeric error code while discarding provider error text.
   Raw provider responses and credentials are never logged.
2. Synchronize provider opt-out error `21610` from both rejected creates and
   authenticated delivery callbacks into existing PostgreSQL suppression and
   consent-withdrawal records. This closes the missed-STOP-webhook gap. No
   automatic retries occur after opt-out.
3. Reuse the existing consent and suppression persistence and phone serialization.
   START still releases provider suppression but does not invent fresh consent.
4. Add sanitized configuration diagnostics and a read-only operator inspector:

   ```
   npx tsx scripts/verify-twilio-readiness.ts https://factorflux.co
   ```

   It only performs fixed-host GETs with bounded timeouts and redirects disabled.
   It never reads a database, sends a message, registers a campaign, purchases
   numbers, changes a service, or enables live delivery. Missing credentials stop
   provider inspection. With credentials, it checks the account, exact dedicated
   number, capabilities, exact service, sender membership, effective inbound
   routing, service campaign status and associated brand status. It does not
   mistake campaign status for financial-use approval or service metadata for
   Advanced Opt-Out confirmation.

## Existing workflows preserved and verified

- Both carrier and broker composers use the same configured direct transport;
  `From` and `MessagingServiceSid` are supplied together. Credentials/sender remain
  missing rather than silently substituted with a guessed service.
- Explicit staff confirmation binds recipient, body and current authorized company.
  Current assignment, permissions, contact, consent and suppression are checked
  again before dispatch. Persistent history, delivery status and event audit use
  PostgreSQL.
- Single-use confirmation, idempotency keys, advisory locks, queue leases,
  callback-before-create races, out-of-order statuses, bounded explicit 429 retries
  and unknown-acceptance handling preserve duplicate-send protection.
- Exact public callbacks require account Auth Token HMAC, canonical URL, account,
  service, sender and recipient checks. No auth/notification components were
  changed. The account Auth Token is not an API-key secret.
- MMS attachments are currently rejected intentionally; number MMS capability
  would not imply application support.

## Notification prerequisite status

Task #113, **Fix notification acknowledgement failures**, remains queued.
Task #133, **Unify push notifications across staff and customer portals**, remains
waiting on it. The source still provides durable, permission-scoped desktop bell
alerts for inbound SMS, without exposing content or financial amounts in previews.
Incoming SMS push cannot safely be activated before the shared staff push pipeline
and its authentication/device-isolation prerequisites exist. No competing registry
or one-off push implementation was introduced.

## Verification

- SMS-specific isolated suite: **35 passed**, zero failed/skipped. Includes actual
  PostgreSQL consent, suppression, history, routing, deduplication and callback tests;
  transport/provider readiness tests use fictional responses and never send SMS.
- TypeScript: `npm run check -- --pretty false` passed.
- Production build: `npm run build` passed, including navigation build validation.
  Existing ineffective dynamic-import warning remains.
- Six real-browser carrier/broker composer scenarios passed at desktop, tablet and
  mobile widths. Confirmation, pagination, mocked queue submission and dialog fit
  passed; zero browser runtime errors and no overflow. Frame interval median
  16.7 ms; P95 16.7–16.8 ms. These are development-server/fictional-data observations,
  not live transport or production navigation performance measurements.
- An initial browser attempt used the wrong port/scheme for the local fixture
  harness and failed before reaching the app. Repeating with the correct application
  port and secure-origin allowance passed. The public policy pages were verified
  separately using the external screenshot browser, not the fixture harness.
- The first monolithic regression attempt hit the shell's five-minute limit before
  completion. Full coverage was rerun as two fresh disposable-database shards
  covering all 155 test files: **821 passed** (467 + 354), zero failed,
  cancelled or skipped. Shard test durations were 68.35 and 79.22 seconds.

## Required before a live test

1. Repair the read-only Twilio connection separately if it is needed for chat
   inspection, and supply the server Account SID, account Auth Token and Messaging
   Service SID through Replit Secrets. Do not paste credentials into chat.
2. Configure the approved dedicated sender and canonical callback origin for the
   intended runtime, without enabling outbound delivery as a side effect.
3. Verify active ownership/SMS capability, sender membership, approved brand and
   `VERIFIED` campaign, and exact registered message flow/samples.
4. Obtain documented Twilio clearance for the actual factoring/financial messages.
   Generic customer-care approval or a `direct_lending` flag does not establish
   clearance for factoring or collections. Payment-reminder templates remain
   disabled. The provider's restrictions can apply to business type, not only text.
5. Confirm Advanced Opt-Out and branded STOP/START/HELP replies in Console. Do not
   turn it on speculatively: Twilio documents support involvement to disable it again.
6. Configure inbound POST to
   `https://factorflux.co/api/sms/webhooks/inbound` (or the approved production
   canonical origin). Dispatch supplies each exact status callback:
   `/api/sms/webhooks/status/{messageId}`. No static invented UUID callback.
7. Review policy drafts and consent documentation, approve any production
   configuration/release separately, then authorize an allow-listed live two-way
   test with consenting recipients and explicit cost approval.

## Provider references reviewed

- https://www.twilio.com/docs/messaging/api/service-resource
- https://www.twilio.com/docs/messaging/api/usapptoperson-resource
- https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out
- https://help.twilio.com/hc/en-us/articles/360045004974-Forbidden-message-categories-for-SMS-and-MMS-in-the-US-and-Canada
