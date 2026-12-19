// Read-only preflight. No database, provider calls, token creation or configuration values in output.
import { getApps } from 'firebase-admin/app';
import { notificationRuntime, webPushConfig, pushReadiness } from '../server/services/pushConfig';
const expected = process.argv[2];
if (!expected) throw new Error('Specify the expected Firebase project ID');
const runtime = notificationRuntime();
const checks = {
  adminMatches: getApps().some(app => app.name === '[DEFAULT]' && app.options.projectId === expected),
  webProjectMatches: process.env.PUSH_FIREBASE_PROJECT_ID === expected,
  webConfigValid: !!webPushConfig(expected),
  productionEnvironment: runtime.environment === "production",
  registrationFlagEnabled: process.env.UNIFIED_NOTIFICATIONS_ENABLED === "true",
  productionRegistration: runtime.environment === 'production' && runtime.enabled,
  liveExplicitlyOff: process.env.UNIFIED_PUSH_LIVE_ENABLED === 'false' && !runtime.live,
};
console.log(JSON.stringify({ ...checks, webFields: pushReadiness().webFields, registrationExplicitlyOff: process.env.UNIFIED_NOTIFICATIONS_ENABLED === "false", registrationNeedsNormalization: process.env.UNIFIED_NOTIFICATIONS_ENABLED?.trim().toLowerCase() === "true" && !checks.registrationFlagEnabled }));
if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
