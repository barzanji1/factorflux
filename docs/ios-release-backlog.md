# iOS release backlog

**Paused (29 December 2026).** Feature scope is not complete; new features come before TestFlight.
Until the owner resumes: no builds, signing changes, Firebase replacement, test account
reactivation or TestFlight. Background detail is in `mobile-release-checklist.md`.

## Build
- [ ] Build on a Mac with Xcode 26, not 27 (Capacitor 7 has no UIScene support; upgrading needs 8.5).
- [ ] CocoaPods installed; `npm ci`, `npm run build`, `npx cap sync ios` from the released commit.
- [ ] Rebuild after the new features; the synced web bundle in this workspace is out of date.
- [ ] Keep the Mac checkout's Firebase file and project settings when updating from `main`.
- [ ] Version 1.0.0 (build 1) is set; confirm before upload.
- [ ] App must target `https://factorflux.io` (set in `client/.env.production`).
- [ ] Set `VITE_SENTRY_DSN` on the Mac if crash reporting is wanted.

## Firebase
- [ ] The repository `GoogleService-Info.plist` is for `com.spectrumnest.app`. Use one for
      `com.truckingprosfinancial.factorflux`, from the Firebase project the server uses, added to the App target.
- [ ] `android/app/google-services.json` has the same problem (Android, later).

## Signing
- [ ] Select the Apple team (none set in the repository; signing is Automatic).
- [ ] Enable Push Notifications for the bundle ID; certificate and provisioning profile.
- [ ] App Store Connect app record.

## Push notifications (mandatory launch requirement: staff, carriers, brokers)
- [ ] APNs key uploaded to Firebase.
- [ ] Production push settings on Railway confirmed (not verified).
- [ ] Real device: permission, registration, foreground, background and cold-start delivery,
      tap routing, device removed at sign-out.

## Account deletion
- [ ] None found in the app. Apple may reject an app that creates accounts without it.
      Needs a product decision and approval before building.

## Test accounts
- [ ] Carrier test accounts 20, 21, 22 (`+ffval-`) are suspended with random passwords; their test
      companies are inactive. Reactivate only with approval, then set a password by reset email.
- [ ] No broker test account exists. Creating one needs an invitation, and activation is disabled.
- [ ] Staff test login and an App Review demo login.

## Device and store checks
- [ ] Device test list and known document-preview gap in `mobile-release-checklist.md`.
- [ ] Store listing, privacy answers, screenshots; confirm the home-screen name "FactorFlux".
- [ ] Submission to Apple needs the owner's approval.
