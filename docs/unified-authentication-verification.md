# Unified authentication and customer invitations

## Status and boundaries

Implemented in development on 2026-12-05. No production migration, production
data modification, live invitation/recovery email, or deployment was performed.
Earl and financial calculations/approval controls were not changed.

The additive `migrations/0085_external_access.sql` was applied only to the
managed development database after confirming that the running application and
the development SQL connection targeted the same database. Do not use a broad
schema push to roll this out.

A read-only development inventory, excluding fictional test accounts, found
five staff identities, zero carrier/broker identities, and zero ambiguous
normalized emails. This is **not** a production inventory. Existing identities,
password hashes and company IDs were preserved; no historical identities were
merged or relinked and no cross-store uniqueness index was imposed blindly.

## Architecture

```text
Existing /login and unchanged diamond/card presentation
  |
  +-- POST /api/auth/login
       | normalized email -> resolve ALL credential realms
       | ambiguity -> deny; browser-supplied role never selects identity
       |
       +-- staff -> existing bcrypt/status/permission handling
       |             -> rotated PostgreSQL Express session -> staff dashboard
       +-- carrier -> existing carrier identity and authorized company binding
       |             -> revocable external cookie session -> Client Portal
       +-- broker -> existing broker password/session infrastructure
                     -> external session + hashed broker cookie -> Broker Activity

Authorized staff + current module permission + company assignment
  -> profile/Admin invitation manager
  -> email + existing company + external role + hashed 48-hour invitation
  -> TPF-branded existing Resend transport, explicitly disabled by default
  -> /activate#token=... -> memory-only token; remove fragment before telemetry
  -> transaction: lock + recheck issuer authority + create account
                  + bind existing company + redeem + security audit

Recovery -> neutral response -> hashed 30-minute reset
  -> reset transaction: replace bcrypt hash + increment credential version
                        + consume resets + invalidate existing sessions + audit

Web and Capacitor share those server decisions and API guards.
Native uses the existing Capacitor HTTP/cookie bridge, not new bearer tokens
in Preferences. App URL handlers allow only activation/reset destinations.
```

The dispatcher passes a request-local staff snapshot to the existing login
handler, avoiding an additional sequential staff lookup. Password comparison,
status checks, permission resolution and the public response remain in that
handler. The private snapshot is never returned to the browser.

## Authorization and compatibility

- External roles are not staff permission roles and never populate
  `session.user`. Current account status, company binding and credential version
  remain authoritative on protected requests.
- The staff API guard and existing concrete API-prefix inventory remain in
  place, including internal Broker Activity, administration, financial controls
  and Earl. The external landing is `/broker/activity`, not the internal
  `/broker-activity` staff route.
- Invitation management checks existing module permissions (`carriers` or
  `brokers`) and employee company assignment. Any saved permission rows replace
  role defaults; they are not added to them. Redemption also rechecks the
  issuer's current status, effective permissions and assignment.
- Additional representatives can share an existing company. Existing
  company-scoped document/ticket/invoice guards are reused. User-private notes,
  chat identity, notifications and device registrations were not broadened into
  company-shared records.
- Public registration is denied on legacy client/carrier/broker HTTP aliases.
  Old login URLs redirect to the single login; legacy account verification,
  broker magic links and approved carrier access remain compatible.
- Existing carrier JWTs can be upgraded once into the cookie session. That
  bearer is then revoked. JWT authorization also checks current status,
  credential fingerprint/version and explicit revocation.
- Logout, reset and deactivation clear applicable server sessions. Current
  account/version checks also reject stale legacy carrier session snapshots.
  Account changes clear role hints and portal query caches.
- Invitation/reset tokens are purpose-separated, random, hash-only in normal
  application storage and single-use. Inspection does not redeem a token;
  scanners cannot activate an account by fetching the email link.
- Activation rejects body overrides of invited email, role or company. Row
  locks, normalized-email advisory locks and transactional audit protect
  concurrent invitation issuance/redemption and rollback.
- New public account pages suppress third-party fonts and Sentry collection.
  Optional portal fonts load independently and cannot reject the critical
  stylesheet when a provider is unavailable. No new polling or backdrop blur
  was added.

## Email safety and operational use

`ACCESS_EMAIL_DELIVERY_ENABLED` must be exactly `true` before the new transport
sends invitation or reset email. It was **not enabled** during this work.
Disabled or failed invitation delivery is visible in management; it is not
reported as a successfully delivered email.

Invitation/recovery email uses the existing canonical application origin and
TPF branding, never the administrator's Preview host. Sensitive email bodies
and token-bearing retry payloads are not retained in the staff email log.
Do not retry a sensitive message by recovering its original token from storage:
resend issues a new token and invalidates the previous generation.

## Verification evidence

- Full isolated regression run: **751 passed, 0 failed, 0 skipped**, 143 test
  files. Output: `generated-artifacts/backend-incident/unified-access-verified.log`.
  Disposable PostgreSQL/S3 fixtures, not production data, were used.
- TypeScript: `npm run check -- --pretty false` passed.
- Production build and navigation validator: `npm run build` passed.
- Targeted entry/navigation/diamond/reduced-motion/deep-link rechecks:
  **15 passed** after the final public-entry privacy/styling changes.
- Four additional customer-session resilience checks passed: malformed legacy
  storage, offline retry, 401 versus 503 handling, and credential-free storage.
  The nine invitation integration checks also passed again after adding
  expired-invitation resend coverage.
- Final sign-out review found and corrected a native cleanup-order regression.
  Device unregistration now runs while the cookie is authenticated, followed
  by Firebase token deletion, Preferences cleanup, session revocation and local
  navigation. Failures remain visible instead of redirecting as though sign-out
  succeeded. Five native sign-out ordering/failure checks passed; the real
  PostgreSQL client integration also proves server token deactivation and
  subsequent registration by another account. Both client and invitation
  integration suites passed again (10 checks).
- New real-PostgreSQL integration coverage includes hash-only expiry,
  multi-representative binding, duplicate prevention, role/body override
  rejection, resend/revoke, concurrent redemption, injected audit failure and
  atomic rollback, issuer permission/assignment changes, role-directed HTTP
  sessions, closed registration, cross-origin denial, cross-realm ambiguity,
  deactivation and password-reset session invalidation.
- Existing client/broker integration suites passed, including verified tenant
  isolation, unauthorized document access, real isolated S3 paperwork,
  JWT binding changes, financial gates and broker-scoped conversations.
- Real Chromium against the compiled frontend: **10 journeys/checks passed,
  no runtime errors**. Admin, manager and employee login; profile invitations;
  carrier and broker activation/login/refresh; rejection/redirection of direct
  staff URLs; staff API rejection; 390px recovery and 820px invitation-only
  layouts. All accounts/companies were fictional.
- Separate mobile-width web reset check passed: token fragment removal,
  successful password change, previous session invalidation, old password
  rejection, and sign-in with the new password.
- A real HTTP boundary matrix denied **180 requests** across all **85 declared
  staff API prefixes**, plus document/download, search, report and invitation
  paths, for both external roles. Each returned 401 or 403 before staff data.
- Browser evidence/results are under `generated-artifacts/unified-access/`.
  Test credentials/token captures are excluded from Git and overwritten by
  fixture cleanup. Fictional accounts/companies were removed and temporary
  benchmark servers stopped. Do not publish the fixture file.

### Controlled production-frontend comparison

Five interleaved cold Chromium profiles per build, 1440×1000, same backend,
same fictional staff account, blocked external providers, same local machine.
The baseline frontend was built from the pre-change Git checkpoint. This
isolates frontend overhead; it does **not** compare two production backends or
establish production-network/native-device latency parity.

| Metric | Baseline | Candidate |
|---|---:|---:|
| Median login form readiness | 721.9 ms | 673.4 ms |
| Median authentication API, same backend | 806.5 ms | 795.2 ms |
| Median sign-in to ready dashboard | 1875.9 ms | 1789.9 ms |
| Sample P95 sign-in to ready dashboard | 2044.2 ms | 1904.5 ms |
| Median Reports navigation | 101.1 ms | 93.9 ms |
| Sample P95 Reports navigation | 142.6 ms | 152.1 ms |
| Median frame interval | 16.7 ms | 16.7 ms |
| Median per-run P95 frame interval | 83.3 ms | 66.7 ms |

Reports navigation P95 increased 9.5 ms, within the approved 10 ms / 5% maximum
tolerance (whichever is larger). Sign-in P95 improved in this sample. These
headless frame tails do not justify claiming sustained 60 FPS on real devices.
Raw per-run measurements and before/after screenshots are in
`generated-artifacts/unified-access/benchmark/`.

Staff revisits retain their original verification path. Anonymous login does
not wait on an added session-bootstrap request. Cross-portal entry uses one
server session check; ordinary sidebar navigation adds no new authentication
request. External portal entry modules remain conditional imports.

## Native verification: explicitly blocked, not passed

Android Capacitor sync and App-plugin registration passed. iOS plugin/Podfile
configuration was updated, but CocoaPods and Xcode are unavailable here.
No physical iOS/Android device, signed native build, cold/warm app launch,
native cookie persistence, or installed/uninstalled deep-link fallback was
verified. URL allowlist unit checks are not a substitute for those tests.

The custom `factorflux://access/...` handler is configured on both platforms.
HTTPS domain associations, signing entitlements, DNS/hosting publication and
app-store releases were not changed. Those require separate approval.

## Approved rollout and rollback checklist

1. Obtain explicit approval before production inspection/migration or delivery.
   Inventory production realms and normalized-email conflicts read-only using
   the actual Railway database; development results are not proof of its data.
2. Take an approved database/schema backup. Review and apply only the additive
   migration to the confirmed target, before switching application code. Do not
   automate production schema changes through post-merge/startup.
3. Qualify signed iOS/Android cookie and deep-link behavior and production
   network/API timings before customer rollout.
4. With separate live-email approval, enable delivery and send one authorized
   pilot invitation; verify the canonical link, expiry and session lifecycle.
   Publishing remains a separate user action.
5. For rollback, stop invitation issuance/delivery and retain the additive
   schema and security audit. Restore compatible application code with a
   public-registration-disabled compatibility patch. Revoke new challenges or
   sessions as necessary; do not delete or silently relink invited accounts.
   Never restore a database or re-enable public registration automatically.

Pre-change checkpoint: `checkpoints/pre-unified-auth-20261205T161752Z`.
The final implementation is captured in the completion checkpoint.
