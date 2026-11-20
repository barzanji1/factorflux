# FactorFlux Capacitor carrier portal

## Scope and entry points

This is the existing React/Vite codebase, wrapped by Capacitor 7 (compatible
with this project's Node 20 runtime), not Expo or a separate backend. The web
build command is unchanged. Native project ID:
`com.truckingprosfinancial.factorflux`; native app name: `FactorFlux`.

- `/portal`: new carrier client entry, dashboard after client sign-in.
- `/portal/sign-in`: client email/password sign-in.
- `/register`: client registration; verification and approval remain mandatory.
- `/portal/submit`, `/portal/tracker`, `/portal/submissions/:id`,
  `/portal/notifications`, `/portal/profile`: authenticated mobile client.
- Staff sign-in remains `/login`; the existing staff home is `/`, not a new
  `/dashboard` route. Staff use existing server sessions and permissions.
- Existing legacy carrier routes and session APIs are retained. The new login
  includes **Use existing carrier portal**, `/portal/login?legacy=1`.
  Existing web links to legacy `/portal/login`, `/portal/register`,
  `/portal/dashboard`, `/portal/submit`, `/portal/submissions`, `/portal/chat`,
  and `/portal/profile` continue using the existing app when no new-client mode
  is selected. After a new client signs in, the overlapping paths use the new
  JWT interface on full page loads. `/portal/chat` remains legacy.
- Broker portal entry remains separate.

The new client entry does not mount staff authentication, staff navigation, or
the staff query cache. JWTs never authorize staff APIs, and staff cookies never
authorize client APIs. Client data is scoped by portal account **and** carrier.

## Backend contracts

See `docs/client-api.md`. Use the real `/api/client/login` and
`/api/client/register` endpoints, not the nonexistent `/api/client/auth/*`.
The client JWT is not a staff role token. Intake uses the actual bank/broker/
branch and financial workflow requirements rather than silently dropping them.
The requested invoice date is stored as optional carrier-provided metadata
(required by the new form), independently of receipt, aging, or funding dates.
Dashboard totals include all-time verified net funding as well as the original
weekly fields, so the new portal does not mislabel a weekly total as all-time.

Added minimal authenticated endpoints:

- `GET /api/client/profile`: allow-listed company/contact/MC fields only.
- `GET /api/client/notifications?page=1`: 15 per page, unread count.
- `PATCH /api/client/notifications/:id/read`: own notification only, idempotent
  read timestamp. Listing never marks items read.

Funding/note changes persist one inbox notification per event in the same
transaction, independent of device count/delivery. Only client-visible notes
enter this inbox; private staff notes remain private. Historical delivery
events are backfilled once per event, not once per device.

Apply additive `migrations/0061_client_portal_notifications.sql` and
`migrations/0062_client_invoice_date.sql` after migration
0060 to each app database before releasing this version. They have been applied to
the workspace's app-configured PostgreSQL connection; this does not assert that
a separately configured deployment database has been migrated. Do not run a
broad schema push or replace the existing database.

## Native build

Set the **public build-time configuration** `VITE_API_BASE_URL` to the HTTPS
origin of the existing backend (no trailing path). It is not a credential.
Do not put database, AWS, Firebase server credentials, or JWT signing secrets
in any `VITE_*` variable.

```sh
npm run check
npm run build
npx cap sync android
npx cap sync ios
```

`webDir` is `dist/public`, exactly the existing Vite output. Rebuild and sync
after every frontend/configuration change. Native startup rejects a missing or
non-HTTPS API origin rather than accidentally sending credentials to a local
WebView server. Native relative staff requests are mapped to that backend;
ordinary web requests remain same-origin. Client endpoints alone accept the
bundled Capacitor origins for bearer-authenticated CORS; staff CORS is not
opened globally.

The Linux workspace can generate/copy the native projects. It does not have
Xcode, CocoaPods, Android SDK, or Java configured for native compilation here.
Complete iOS builds, provisioning/signing, and device verification in Xcode on
macOS; Android builds/signing in Android Studio with the required SDK/JDK.
Signing credentials and local build outputs are ignored. Nothing has been
published to either store.

## Firebase/device notifications

Native push uses `@capacitor-firebase/messaging` so both platforms provide
**FCM registration tokens**, matching the existing Firebase Admin sender.
An iOS APNs device token from `@capacitor/push-notifications` must not be passed
to that sender. The requested standard push package remains installed, but is
excluded from native plugin loading to avoid competing iOS notification
delegates. Only the Firebase messaging delegate is active.

Before running the native app:

1. Create/register iOS and Android Firebase applications with the exact bundle
   ID above in the Firebase project used by the backend.
2. Place `google-services.json` at `android/app/google-services.json`.
3. Add `GoogleService-Info.plist` to the iOS App target in Xcode and ensure it
   is copied into the app bundle. These local configuration files are ignored;
   they are not generated from the server service account.
4. Configure APNs credentials in Firebase and Push Notifications/Background
   Modes capabilities and signing for the iOS target. The project includes
   development/release push entitlements and remote-notification background
   mode.
5. Run native sync and compile on the appropriate platform.

The app restores listeners/registration when notification permission is already
granted. The Notifications screen has an explicit Enable button for first-time
permission. Foreground messages appear on the Notifications screen; taps navigate
to the owning submission. Device token refreshes are registered, listeners
clean up, and logout attempts device unregistration before clearing access.
Local sign-out still completes if the device is offline. The backend independently
checks current account/carrier ownership before push delivery.

Preview never sends real push. Physical foreground/background/cold-start
delivery and deep-link behavior require configured Firebase and real devices;
browser tests cannot verify those paths.

## Storage and permissions

Per the brief, native JWT storage uses Capacitor Preferences; web uses
localStorage. **Preferences is not encrypted Keychain/Keystore storage.**
Tokens expire after one hour and remain subject to server account checks.
Passwords are never persisted. Logout clears client queries and credentials;
in-flight responses from a previous session are rejected.

The native projects include camera/photo permission descriptions, Android
notification permission, and iOS required-reason privacy declarations for
Preferences/Filesystem. Android application backup is disabled. Review the full
privacy disclosure and encryption/export declarations before App Store release;
these are not a substitute for a product privacy review.

## Verification boundaries

API integration tests use fictional accounts and rollback, with a real S3
document upload/download and mocked email/FCM. Browser tests use the compiled
production frontend, fictional fixtures, real client login and server APIs.
No real staff/client financial records or payments should be changed for tests.
Native camera, secure cookie behavior for staff on devices, push delivery,
signing, and store review still require platform/device checks.
