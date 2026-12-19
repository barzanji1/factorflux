# Unified notifications — implementation and verification

Verified December 6, 2026. This is an implementation result, not a new task or plan.
No deployment, production migration, live push, SMS, or email was initiated.

## Task 113: acknowledgement failures

The task queue reports a concurrency limit, not a missing technical dependency.
The personal `/api/internal/notifications` inbox incorrectly inherited
manager-only Broker Activity report authorization. Active employees/agents can
now list and acknowledge their own notifications without gaining report access.
Writes remain owner-scoped, idempotent and persistent. Other users' identifiers
return 404. Suspended staff, hostile origins and malformed/opaque origins are
rejected. Proxied same-origin requests and allowed native origins remain valid.

Acknowledgement checkpoint: `b7bbf66`. Additional whole-suite origin and
staff-role regression coverage is included in the unified notification checkpoint.

## Task 133: delivered locally

- Extended the existing PostgreSQL device registry, persistent staff/customer
  inboxes and leased push-delivery worker; did not add a competing delivery loop.
- Added staff, carrier and broker ownership, multiple installations and authorized
  representatives, separate read/acknowledgement state, account push preferences,
  pagination and authenticated deep links.
- Added browser FCM with a bundled same-origin service worker and reused native
  Capacitor/Firebase registration, foreground and tap handlers. Browser Firebase
  SDK initialization waits for enrollment/resumption of an already-enrolled device.
- Added explicit environment/project binding and disabled-by-default activation.
  Unknown historical tokens are not silently assigned to a new environment.
- Made fresh carrier cookies authoritative over stale stored bearer credentials;
  bearer-only installations still have an authenticated upgrade path.
- Registration checks the expected principal, installation and session binding.
  Logout fences pending registrations, deactivates session-owned tokens, and
  refuses to report successful sign-out when required device cleanup fails.
- Push transport uses generic TPF previews, not invoice amounts, customer names,
  SMS bodies or funding details. Rich records remain in the authorized inbox.
- Provider acceptance, reading, explicit acknowledgement and business resolution
  remain distinct. Successful provider acceptance does not prove handset delivery.
- Preserved existing Resend workflows. New projections neither replace nor
  duplicate email delivery.

### Committed-event coverage

Customer inboxes and appropriate per-device push obligations cover invoice
status/document/receipt/chargeback/broker-confirmation events, payout payment-state
changes, fuel-advance changes, submission review and funding history, staff
submission notes, document acceptance/rejection/unreadable reviews, recorded cash
applications, staff broker notes and service-ticket history.

Customer submissions/documents, client notes, broker notes/documents and service
ticket changes reach authorized staff workflows. Incoming SMS uses its existing
authorized desktop notification record; the unified worker bridges that record
to enrolled staff devices without a Twilio or authentication rewrite.

Only committed, customer-visible lifecycle/history records are projected.
Uncommitted validation failures and internal OCR classifications are not
represented as completed funding or customer-facing decisions.

Projection receipts and unique delivery keys prevent replay of the same source.
The migration marks historical records as already observed to avoid a historical
notification burst. Missing devices or denied permission never remove persistent
inbox history; newly opting in does not resend the entire historical inbox.

Financial mutation transactions only capture canonical audit/history events.
Recipient selection, inbox projection and provider delivery run afterwards.
Push outages, token rejection and retry exhaustion do not reverse or modify
committed financial records.

### Reliability and authorization

- Bounded batches, database leases, lease recovery, finite retries/backoff,
  per-attempt outcomes and invalid-token deactivation.
- Current staff permissions/assignments, customer company binding, verification,
  auth version, session validity and push preference are rechecked before sending.
- Company-scoped customer history prevents a reassigned representative from seeing
  the previous company's notifications.
- Native CORS preflight, same-origin/CSRF protections, private/no-store responses,
  relative destination allowlists and session-aware stale-device cleanup.

## Checks performed

| Check | Result |
| --- | --- |
| Whole regression suite | **832 passed, 0 failed, 0 skipped** across 158 files in two isolated PostgreSQL shards |
| TypeScript | `npm run check -- --pretty false` passed |
| Production build | `npm run build` passed, including worker build and existing shell guard |
| Worker syntax | `node --check dist/public/ff-push-sw.js` passed |
| Preview worker route | HTTP 200, JavaScript content type, no-cache |
| Browser UI | Six staff/carrier/broker desktop/mobile flows passed; zero uncaught errors or horizontal overflow |
| Provider safety | Injected transports/fictional UI APIs only; no live provider requests |

The integration tests cover ownership, fresh-cookie precedence and legacy upgrade,
cross-company history, malformed/cross-site origins, native preflight, idempotent
reads/acknowledgement, representative fan-out, environment isolation, token
rotation, retry/lease recovery, invalid tokens, session revocation and unchanged
financial records after failed delivery.

Browser checks render the actual application using fictional APIs, not real
customer accounts. Real-account and physical-device delivery were not verified.
Screenshots and machine-readable results are under
`generated-artifacts/unified-notifications/` (intentionally excluded from Git).

## Controlled frontend performance

Three interleaved cold Chromium profiles per condition; baseline `b7bbf66`;
both production frontends served locally with identical fictional API responses;
1440 × 1000 viewport; no simultaneous regression/build run.

| Median measurement | Baseline | Candidate |
| --- | ---: | ---: |
| Scrolling frame interval | 16.7 ms | 16.7 ms |
| P95 scrolling frame interval | 16.8 ms | 16.7 ms |
| Sidebar navigation | 113.1 ms | 96.2 ms |
| Cold profile ready | 2626.8 ms | 2966.1 ms |

Scrolling remained approximately 60 FPS and navigation did not regress in this
sample. Cold profile readiness was **339.3 ms slower**; do not interpret this small
synthetic sample as proof of zero startup regression or as production latency.
The tested candidate loaded 13,949 additional decoded JS/CSS bytes and three
additional resources across profile/navigation. A larger cold-start/per-device
sample remains a release-performance qualification item.

Reproduce UI checks with `node scripts/verify-unified-notifications.mjs`.
The performance script is `node scripts/benchmark-unified-notifications.mjs`;
it expects the baseline production frontend in
`generated-artifacts/unified-notifications/baseline/dist/public`.

## Registration-only preflight (December 19, 2026)

Run `NODE_ENV=production npx tsx scripts/check-push-config.ts factorflux-d7795`
in the candidate source environment on each host, not in the production web
process. This is a local configuration check, not proof of provider access or
the settings loaded by a running deployment. It reports booleans only.

1. Confirm the default Admin project matches the Firebase web app. Verify the
   web SDK settings and **public** Web Push certificate in Firebase Console.
   Check the FCM Registration API, Firebase Installations API, FCM HTTP v1 API,
   allowed web origins and service-account messaging permissions.
2. With configuration and release approval, use `PUSH_ENVIRONMENT=production`,
   `UNIFIED_NOTIFICATIONS_ENABLED=true`, `UNIFIED_PUSH_LIVE_ENABLED=false`.
   Registration does not require live sending. Keep Replit web-only; only
   Railway runs workers. Do not use production credentials for test fixtures.
3. On a supported browser open the approved HTTPS site directly (not embedded).
   Sign in with a test account, open Notifications (carrier) or Preferences
   (broker), choose Enable device notifications and Allow. Verify the worker
   scope is `/`, the device reports registered with live delivery off, and a
   refresh retains that state. Never copy tokens into logs or screenshots.
4. **Do not enable a shared production queue for a one-device test.** Queued
   deliveries can accumulate while sending is disabled. Use an isolated queue
   containing only the approved synthetic account and device, or enforce an
   equivalent recipient restriction on both senders. Get explicit authorization
   before enabling delivery there. Verify foreground inbox refresh, background
   receipt and click routing, then disable the device and check that a later
   test event creates no delivery to it. Restore live sending to false and
   verify it. Broad activation requires a separate release decision.

## Historical activation / release gates (December 6, 2026)

1. **Production remains unchanged.** New migration
   `0089_unified_notifications.sql` was applied only to development/test databases.
   Production migration and deployment need separate approval.
2. None of the new push environment/configuration values are currently configured:
   `PUSH_ENVIRONMENT`, `PUSH_FIREBASE_PROJECT_ID`, `UNIFIED_NOTIFICATIONS_ENABLED`,
   `UNIFIED_PUSH_LIVE_ENABLED`, `PUSH_WEB_API_KEY`, `PUSH_WEB_APP_ID`,
   `PUSH_WEB_SENDER_ID`, `PUSH_WEB_VAPID_KEY`. Existing Firebase Admin initialization
   alone does not establish browser enrollment or an environment-specific project
   binding. The public web configuration is not a server credential.
3. Before live approval, verify separate environment/project mappings, native
   Firebase/APNs application configuration, browser VAPID configuration and the
   canonical HTTPS service-worker scope on the actual published origin.
4. Real iOS and Android tests remain mandatory before release: foreground,
   background/terminated taps, permission denial/revocation, offline recovery,
   token rotation, reinstall, multiple devices, account switching, logout and
   session revocation. These gates did **not** block local implementation.
5. Complete real-browser/real-device cold-start and production-scale qualification;
   the local result above is not a complete production performance certification.
6. Task cards still report 113 queued for concurrency and 133 waiting on 113.
   Implementation was executed directly without waiting on those queue states;
   this report does not claim the task cards or accepted dependency metadata were
   changed.

Live transport remains disabled. No production deployment or authorized
live-notification test has been performed.
