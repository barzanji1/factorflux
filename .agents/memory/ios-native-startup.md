---
name: iOS native startup
description: Splash, Firebase and UIScene constraints for the installed app.
---
- The app hides the splash itself when the first non-loading screen is rendered; any new boot-level loading state must carry `data-boot-pending`, or the splash lifts too early. The native duration is only a fallback.
- Capacitor 7 has no UIScene support. It first arrived in 8.5 (required to build with Xcode 27), so it is a major upgrade to plan, not a startup patch.
- The repository Xcode project does not reference the Firebase plist; the working one lives in the user's Mac checkout. Never overwrite their plist or project file.
