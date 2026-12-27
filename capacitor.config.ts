import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.truckingprosfinancial.factorflux",
  appName: "FactorFlux",
  webDir: "dist/public",
  server: { androidScheme: "https" },
  // Matches the launch screen and Welcome so the web view never shows white.
  ios: { backgroundColor: "#061925" },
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
  plugins: {
    CapacitorHttp: { enabled: true },
    CapacitorCookies: { enabled: true },
    SplashScreen: { launchAutoHide: true, backgroundColor: "#061925" },
    FirebaseMessaging: { presentationOptions: ["badge", "sound"] },
  },
};
export default config;
