import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.truckingprosfinancial.factorflux",
  appName: "FactorFlux",
  webDir: "dist/public",
  server: { androidScheme: "https" },
  // Android 15 (target SDK 35) draws edge-to-edge; keep content clear of system bars.
  android: { adjustMarginsForEdgeToEdge: "auto" },
  // FirebaseMessaging supplies FCM tokens on both platforms. Do not load the
  // competing PushNotifications iOS delegate; its APNs token is not an FCM token.
  includePlugins: [
    "@capacitor/app",
    "@capacitor/preferences", "@capacitor/camera", "@capacitor/filesystem",
    "@capacitor/haptics", "@capacitor/share", "@capacitor/status-bar", "@capacitor/splash-screen",
    "@capacitor-firebase/messaging",
  ],
  // Allows Safari Web Inspector. Remove before TestFlight/App Store builds.
  ios: { webContentsDebuggingEnabled: true },
  plugins: {
    CapacitorHttp: { enabled: true },
    CapacitorCookies: { enabled: true },
    SplashScreen: { launchAutoHide: true, backgroundColor: "#1a2744" },
    FirebaseMessaging: { presentationOptions: ["badge", "sound"] },
  },
};
export default config;
