# Carrier and broker SMS — implementation and verification

**Current push status:** The unified worker now bridges committed incoming-SMS
desktop notifications to enrolled staff devices. Live activation remains off.
See [unified notification verification](unified-notifications-verification.md).
The phase-one scope below describes the original independent SMS implementation.

## Delivered scope

Core SMS runs independently of unified push notifications. No shared authentication,
native credential, FCM device registry, financial transaction, or notification-component
code was changed. The existing desktop notification table is reused for staff alerts.
Only incoming-SMS push delivery remains deferred to the unified notification work.

- Carrier and broker profile **Send SMS** buttons open an on-demand composer/history dialog.
- Registered primary contacts, carrier owners and active broker-branch contacts are
  selectable. Each identity/normalized number needs its own documented consent.
- Eight template choices are present. Funding completion requires an actual paid
  payout with `advance_paid_at`; invoice status alone is insufficient. Invoice
  placeholders are resolved from that payout's invoice. Payment reminders remain
  disabled pending explicit Twilio financial-messaging approval.
- Separate final confirmation binds staff identity, company, contact, exact phone,
  payout evidence where applicable, and message body. Editing invalidates confirmation.
- Message history is paginated at 15 records, with manual refresh and no SMS polling.
- Outbound messages are durable before dispatch. Status distinguishes queued,
  accepted, delivered, failed, undelivered and uncertain acceptance.
- Signed inbound messages are deduplicated and routed only through current verified
  contact bindings. Shared/unknown numbers remain in the restricted `/sms-review`
  workflow; they are never assigned by most-recent outbound activity.
- Restricted reviewers can associate a reply to an existing matching contact with
  a required explanation. Association does not grant consent.
- Authorized staff receive persistent desktop bell entries with secure destinations.
  Alert previews contain no message body, phone number or financial amount.
- STOP variants and manual revocation suppress that recipient across TPF company
  links in the same environment. Staff cannot override STOP. Recipient START removes
  suppression but still requires fresh documented consent; HELP never grants consent.

## Safety and reliability

The new tables are `sms_consents`, `sms_suppressions`, `sms_messages`, and `sms_events`.
The additive migration was applied only to the confirmed Replit-managed **development**
database. Production uses the external Railway target; no production migration or
deployment was performed. Migration SQL does not run at application startup.

Effective module permissions are resolved using existing replacement semantics.
Record assignment, current active staff status, unchanged contact identity/phone,
consent, suppression, sender, and usage budget are checked again before dispatch.
Reviewing globally unassociated messages requires an active manager/admin with
both carrier and broker access. Customer sessions cannot invoke staff SMS APIs.
Exact callback paths alone are public; they require account Auth Token signatures
against a configured canonical HTTPS origin, account/sender/recipient checks and
appropriate form-encoded parameters. Request Host cannot supply the signed origin.

Confirmation retries are idempotent. Explicit provider rate-limit rejection can
retry with bounded backoff; timeouts, 5xx and abandoned send leases become
`acceptance_unknown`, not automatic resends. Signed delivery callbacks can establish
acceptance before the create response returns. Delivered status cannot be downgraded
by a late queued/sent/failed callback. Unknown acceptance requires provider reconciliation
before deciding whether a new message is appropriate.

SMS is never called from funding, reserve, payment or invoice financial transactions.
An unavailable SMS provider does not interrupt those operations. No financial
amounts are inserted into templates automatically.

## Twilio connection limitation and release gates

The connected integration documents message **reads only** and a JSON-only proxy
that cannot create Twilio's form-encoded messages. Connecting it did not provide a
usable sending transport or the account Auth Token needed for webhook verification.
The server includes a direct form-encoded Twilio adapter, but live sending is off.
No Twilio account reads containing customer messages were needed for development.

Before live activation, an administrator must separately approve and supply:

1. A funded, authorized Twilio sender/Messaging Service and approved A2P registration.
2. Written provider clearance for TPF's factoring/financial operational use cases.
   Registration alone is not proof the use case is allowed. Payment reminders stay
   disabled in this implementation even if general operational sending is enabled.
3. Advanced Opt-Out configured at the provider for STOP/START/HELP acknowledgements.
   The app returns empty TwiML to avoid duplicate acknowledgements or billable replies.
4. Environment-specific server credentials through secure workspace secrets, not chat.
   An API key secret is not the account Auth Token used to validate callbacks.
5. An approved canonical HTTPS callback origin, sender ownership verification,
   confirmed consent disclosures and a reviewed daily segment ceiling.
6. Separately approved provider/device tests for outbound delivery, inbound replies,
   carrier filtering, STOP/HELP behavior, actual billing and callback retry behavior.
7. A separately authorized production schema/application release.

Keys use the `SMS_PRODUCTION_` or `SMS_DEVELOPMENT_` prefix:
`ACCOUNT_SID`, `AUTH_TOKEN`, `FROM`, `MESSAGING_SERVICE_SID`, `CALLBACK_BASE`,
`WEBHOOKS_ENABLED`, `ADVANCED_OPTOUT_CONFIRMED`, `USE_CASE_APPROVED`,
`A2P_APPROVED`, `LIVE_ENABLED`, `DAILY_SEGMENT_LIMIT`.
Only a production server with all approval gates explicitly true can send.
Non-production sending is always disabled. Overlapping configured account, sender,
or messaging service between development and production fails closed.

Callback paths:

- `/api/sms/webhooks/inbound`
- `/api/sms/webhooks/status/:messageId` (provided per message by the adapter)

The UI's `$0.0083` per segment is an **illustrative base estimate**, not a quote
or an account-specific price. Carrier surcharges, inbound usage, number rental,
campaign/brand registration, monthly campaign fees and taxes may also apply:

- https://www.twilio.com/en-us/sms/pricing/us
- https://www.twilio.com/docs/usage/security
- https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out
- https://help.twilio.com/hc/en-us/articles/360045004974-Forbidden-message-categories-for-SMS-and-MMS-in-the-US-and-Canada

No messages, number purchases, paid registrations, provider configuration changes,
production writes or deployment were performed.

## Verification

- Full disposable-database regression suite: **785 passed**, zero failed/skipped.
- Final SMS-specific suite after the final policy/template changes: **20 passed**,
  zero failed/skipped.
- `npm run check -- --pretty false`: passed.
- `npm run build`: passed, including navigation build verification. Existing Vite
  config, PostCSS and large-chunk warnings remain; no build errors.
- Development application restarted successfully; unauthenticated screenshot
  confirmed the unchanged login renders normally.
- Real compiled-frontend browser fixtures passed carrier and broker flows at
  1440×1000, 820×1180 and 390×844: recipient prefill, live-disabled notice,
  paginated history, prepare/final confirmation, mock queue response, dialog fit,
  confirmation invalidation on edit, and restricted review association. No browser
  runtime errors. All API responses were fictional and provider transport was mocked.
- Signed HTTP callback tests validate signature, wrong account/recipient, unsupported
  media, deduplication and persistence. Fifty concurrent inbound replays produce one
  message and one desktop alert per authorized recipient. An initial callback-load
  test exposed nested pool acquisition; authorization now uses the caller's transaction
  connection so concurrent callbacks do not exhaust the pool.
- Final isolated signed-callback replay measurement: median **6.04 ms**, P95 **7.65 ms**,
  below the 500 ms target. This is a local database/mock-provider measurement, not
  a Twilio network-delivery measurement.
- Tests cover foreign assignments, explicit module denial, inactive staff, recipient
  identity/number changes, consent revocation/STOP after queue, HELP/START, ambiguous
  sender quarantine, confirmation reuse, uncertain acceptance, crashed leases,
  callbacks before create completion, out-of-order statuses, bounded 429 retries,
  segment ceilings, actual payout evidence, branch/owner consent, and environment
  separation. Financial writes exist only as fictional isolated test fixtures.

### Compiled-frontend rendering comparison

Same fixture data, Chromium, routes, viewport sizes and 100-frame sampling method.
Before/after screenshots and raw results are under `generated-artifacts/sms/`.
Ready time includes browser navigation, module initialization and a deliberate
650 ms fixture carrier-read delay; it is not a production latency guarantee.

| Profile / viewport | Before ready ms | Final ready ms | Before median / P95 ms | Final median / P95 ms |
| --- | ---: | ---: | --- | --- |
| Carrier / desktop | 3805 | 3538 | 16.7 / 16.8 | 16.7 / 16.7 |
| Broker / desktop | 1683 | 1758 | 16.7 / 16.8 | 16.7 / 16.8 |
| Carrier / tablet | 2354 | 2158 | 16.7 / 16.7 | 16.7 / 16.7 |
| Broker / tablet | 1626 | 1660 | 16.7 / 16.8 | 16.7 / 16.8 |
| Carrier / mobile | 2075 | 2049 | 16.7 / 16.8 | 16.7 / 16.8 |
| Broker / mobile | 1516 | 1510 | 16.7 / 16.7 | 16.7 / 16.8 |

All final profile runs were within the 5% navigation and +1 ms P95 comparison
thresholds. An earlier after-run showed a 33.4 ms desktop-broker P95 outlier while
the full regression suite was running; the final repeat did not reproduce it.
These are controlled local observations, not a universal 60 FPS claim.
No SMS API requests occur until a composer or review workflow is opened.

Live Twilio end-to-end delivery and actual signed-in customer/staff account behavior
were **not** exercised with real credentials or devices. They remain release gates,
not simulated successes.
