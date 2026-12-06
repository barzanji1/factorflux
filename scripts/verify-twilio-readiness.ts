// Read-only operator diagnostic. No SDK connector, database, SMS, or provider writes.
// Supply the production origin obtained from deployment metadata, never Preview.
import { inspectSmsReadiness } from "../server/services/smsReadiness";

const origin = process.argv[2];
try {
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin || url.username || url.password ||
    /localhost|replit\.dev$/.test(url.hostname)) throw new Error();
} catch {
  console.error("Usage: npx tsx scripts/verify-twilio-readiness.ts https://verified-production-origin");
  process.exit(2);
}
const result = await inspectSmsReadiness({ ...process.env, NODE_ENV: "production" }, {
  productionOrigin: origin, expectedPhone: "+13855503921", expectedService: "FactorFlux SMS",
});
console.log(JSON.stringify(result, null, 2));
// An inspection is not a live transport test or approval to enable delivery.
if (result.checks.some(c => c.status === "blocked")) process.exitCode = 1;
