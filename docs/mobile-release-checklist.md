# FactorFlux mobile release checklist

iOS 1.0.0 (build 1) release branch: `release/ios-1.0.0`. **Not ready to upload
yet**: see "Blockers". No Xcode build has been run on this branch.

## Blockers
1. **`GoogleService-Info.plist` belongs to a different app** (bundle ID
   `com.spectrumnest.app`). Download the file for
   `com.truckingprosfinancial.factorflux` from the Firebase project the server
   uses, replace `ios/App/App/GoogleService-Info.plist`, and add it to the App
   target (it is not in the Xcode project, and the push plugin needs it at
   launch). `android/app/google-services.json` has the same problem.
2. **Signing:** no Apple team is set in the project; APNs key is not verified.
3. **Access applications are not deployed.** "Apply for Access" and "Check
   application status" fail against `factorflux.io` until
   `docs/access-applications-release.md` is carried out.
4. **Invitation links point to `factorflux.co`** (`shared/production-urls.js`),
   which is served separately from the Railway app at `factorflux.io`. Confirm
   both use the same database before relying on invitations.

## Before any TestFlight or App Store build
- `ios.webContentsDebuggingEnabled` is removed on this branch. Keep it out.
- Do not add `server.url`. The app must load its bundled files.

## Known gap
Inline document previews (`<iframe>`/`<img>` pointing at `/api/...` or
`/uploads/...`) in the document preview drawer, document review dialog, invoice
detail and ticket review screens are not expected to render in the installed app.
The open and download buttons use the share sheet.

## Completed
| Item | Result |
|---|---|
| Native projects | `ios/` and `android/` already existed; none created |
| `capacitor.config.ts` | `appId`, `appName`, `webDir: dist/public` correct; no `server.url`; added Android edge-to-edge margins |
| Production API host | `https://factorflux.io` in `client/.env.production` and the Replit shared variable (`.replit`) |
| Replit / localhost URLs | No Replit URLs in app code. Kept on purpose: Capacitor's own `localhost` origins in `server/routes/clientApi.ts` and `server/services/accessSession.ts`, URL-rejection checks, the Vite dev proxy |
| File open/download | Native app only: files are fetched with the signed-in session, saved to the app cache and opened in the share sheet (`client/src/lib/native-files.ts`). Untested on a device |
| Android target API | `targetSdkVersion 36` in `android/app/build.gradle` |
| iOS API rewrite | Compares protocol and host, because `URL.origin` is not reliable for `capacitor://` (`client/src/lib/native-platform.ts`) |
| Sign-out | Installed app now stays in the app instead of opening the browser (`client/src/lib/customer-sign-out.ts`) |
| Android back button | Goes back, or minimizes at the first screen (`client/src/lib/native-platform.ts`) |
| iOS safe areas | `viewport-fit=cover` added at native startup only; padding in `client/src/index.css` |
| Version / build | 1.0.0 / 1 on both platforms |
| App icon | Present for both (TPF mark). Removed the unused alpha channel from the iOS 1024px icon |
| Splash screens | Present for both (see device tests) |
| Checks | `tsc --noEmit`, `npm run build`, `cap sync` (CocoaPods skipped), 15 sign-out/session tests, isolated external-access and client API tests |
| Production sign-in | Staff login, session and logout on `factorflux.io` worked; a staff session got 401 from the carrier profile endpoint |

### Declared permissions
| Permission | Why |
|---|---|
| Android `INTERNET` | API access |
| Android `POST_NOTIFICATIONS` | Push notifications |
| iOS Camera | Photograph paperwork |
| iOS Photo Library, Photo Library Add | The camera plugin refuses to run unless all three camera/photo strings exist |
| iOS `remote-notification`, `aps-environment` | Push notifications |

Android needs no camera or storage permission for the way the camera is used.
Libraries may merge more permissions into the final Android manifest; check it in
Android Studio.

### Not verified
- Production carrier and broker sign-in, role-by-role access, and document
  upload/download against production.
- SMS webhook callback addresses (server and Twilio settings, not in the app).
- Push registration (not tested).

## Remaining: physical device tests
- Cold start, sign-in for staff, carrier and broker; session after backgrounding,
  force-quit and restart.
- Camera capture, file picking, multi-file upload of large files (uploads go
  through Capacitor's native HTTP; progress may not move).
- Open, save and send PDFs and CSVs from every role through the share sheet;
  external links open in the browser.
- Push permission, receipt and tap routing; sign-out removes the device.
- Keyboard covering inputs, especially chat, dialogs and bottom-of-page forms.
- Notch and home indicator in both orientations, including dialogs, drawers and
  toasts, and status-bar text contrast on light screens.
- Android back button with a dialog or drawer open.
- `factorflux://access` activation and password-reset links. Tapping
  `https://factorflux.io` links does not open the app (no associated domains or
  asset links configured).
- Splash: the mark is small and has thin horizontal lines above and below it.

## Remaining: iOS TestFlight
1. On a Mac with Xcode 26 or later and CocoaPods: `npm ci`, `npm run build`,
   `npx cap sync ios`, then open `ios/App/App.xcworkspace`.
2. Replace `GoogleService-Info.plist` (see Blockers) and add it to the App target.
3. Under Signing & Capabilities pick your Apple team (no team is set; signing is
   "Automatic") and confirm Push Notifications for
   `com.truckingprosfinancial.factorflux`.
4. Create the app in App Store Connect, then Product > Archive > Distribute.

## Remaining: Android testing
1. `npm ci`, `npm run build`, `npx cap sync android`, open `android/` in Android
   Studio.
2. Build > Generate Signed Bundle/APK; create and safely store an upload keystore
   (no signing config exists), then upload to Play internal testing.

## Remaining: your action
- Apple Developer and Google Play Console accounts.
- APNs key uploaded to Firebase.
- Signing certificate, provisioning profile, Android keystore.
- Store listing, privacy answers, screenshots, and a reviewer test login.
- Decide on in-app account deletion: none was found in the carrier or broker
  screens, and Apple requires it for apps that let users create accounts.
- The home-screen name is "FactorFlux" (as requested) while carriers and brokers
  otherwise see "Trucking Pros Financial". Confirm that is intended.
- Crash reporting in a Mac build needs `VITE_SENTRY_DSN` set there.
