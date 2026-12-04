// Run explicitly after npm run build, only via the disposable test runner:
// TEST_FILES=scripts/test-support/staff-presence.browser-check.ts npm test
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import express from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import bcrypt from "bcryptjs";
import { pool } from "../../server/db";
import { registerRoutes } from "../../server/routes";
import { serveStatic, serveStaticAssets } from "../../server/static";
import { presenceBrowser } from "./presence-browser.mjs";
import { STAFF_PRESENCE_TIMEOUT_MS, STAFF_PRESENCE_POLL_MS } from "../../shared/staff-presence";

test("production-built staff UI shows real login/logout and closed-browser expiry", { timeout: 150_000 }, async () => {
  // Refuse standalone invocation: fixture creation is never permitted on the
  // application database, even if somebody copies the invocation incorrectly.
  const target = new URL(process.env.RAILWAY_DATABASE_URL!);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.username, "incident_test");
  const prefix = `presence-browser-${randomUUID()}`;
  const actorId = `${prefix}-actor`, viewerId = `${prefix}-viewer`;
  const password = "Fictional-presence-fixture-only-72!";
  for (const [id, firstName, role] of [[actorId, "Presence Actor", "employee"], [viewerId, "Presence Observer", "admin"]]) {
    await pool.query(`INSERT INTO users(id,email,first_name,last_name,password,role,status,verified,is_test_account)
      VALUES($1,$2,$3,'Fixture',$4,$5,'active',true,false)`,
    [id, `${id}@example.invalid`, firstName, await bcrypt.hash(password, 4), role]);
  }
  const app = express();
  app.set("trust proxy", 1);
  serveStaticAssets(app);
  app.use(express.json());
  const PgSession = connectPgSimple(session);
  const store = new PgSession({ pool, tableName: "sessions", pruneSessionInterval: false });
  app.use(session({ store, secret: "disposable-presence-browser-fixture", resave: false,
    saveUninitialized: false, cookie: { maxAge: 8 * 60 * 60_000 } }));
  const server = await registerRoutes(app);
  serveStatic(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  let actor: Awaited<ReturnType<typeof presenceBrowser>> | undefined;
  let viewer: Awaited<ReturnType<typeof presenceBrowser>> | undefined;
  const login = async (browser: Awaited<ReturnType<typeof presenceBrowser>>, id: string) => {
    await browser.navigate(`${base}/login`);
    await browser.waitFor('!!document.querySelector("#ff-login-email")');
    await browser.evaluate(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;
      for (const [selector,value] of ${JSON.stringify([
        ["#ff-login-email", `${id}@example.invalid`], ["#ff-login-password", password],
      ])}) {
        const input = document.querySelector(selector); set.call(input,value);
        input.dispatchEvent(new Event("input",{bubbles:true}));
      }
      document.querySelector('button[type="submit"]').click();
    })()`);
    await browser.waitFor('(location.pathname!=="/login" && !!document.querySelector(".ff-neu-sidebar")) || document.body.textContent.startsWith("Something went wrong")');
    assert.equal(await browser.evaluate('!!document.querySelector(".ff-neu-sidebar")'), true, "Authenticated shell must render without an error boundary");
    assert.equal(await browser.evaluate("document.visibilityState"), "visible");
  };
  const actorDot = `[data-testid="agent-presence"][data-agent-id="${actorId}"]`;
  const isStatus = (status: string) => `Array.from(document.querySelectorAll(${JSON.stringify(actorDot)})).some(node=>node.dataset.presenceStatus===${JSON.stringify(status)})`;
  const metrics: Record<string, unknown> = {};
  try {
    viewer = await presenceBrowser();
    await login(viewer, viewerId);
    await viewer.navigate(`${base}/admin`);
    await viewer.waitFor(`document.querySelectorAll(${JSON.stringify(actorDot)}).length > 0`);
    await viewer.waitFor(isStatus("offline"));
    actor = await presenceBrowser();
    const started = Date.now();
    await login(actor, actorId);
    await viewer.waitFor(isStatus("online"));
    metrics.loginToObservedOnlineMs = Date.now() - started;
    await writeFile("generated-artifacts/backend-incident/staff-presence-users-online.jpg", await viewer.screenshot());
    assert.equal(await actor.evaluate(`(async () => {
      const channels = await fetch("/api/chat/channels",{credentials:"include"}).then(r=>r.json());
      const general = channels.find(channel=>channel.name==="general");
      if (!general) return false;
      const response = await fetch("/api/chat/channels/"+general.id+"/messages",{
        method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({body:"Isolated presence verification message"})
      });
      return response.ok;
    })()`), true);
    // Exercise a second actual module, including the message author's identity.
    await viewer.navigate(`${base}/chat`);
    await viewer.waitFor(`document.body.textContent.includes("Isolated presence verification message") && (${isStatus("online")})`);
    await writeFile("generated-artifacts/backend-incident/staff-presence-chat-online.jpg", await viewer.screenshot());
    metrics.chatAuthorPresenceVerified = true;
    await viewer.navigate(`${base}/admin`);
    await viewer.waitFor(isStatus("online"));
    const logoutAt = Date.now();
    assert.equal(await actor.evaluate('fetch("/api/auth/logout",{method:"POST",credentials:"include"}).then(r=>r.status)'), 200);
    await viewer.waitFor(isStatus("offline"), STAFF_PRESENCE_POLL_MS + 8_000);
    metrics.logoutToObservedOfflineMs = Date.now() - logoutAt;
    await actor.close(); actor = undefined;
    actor = await presenceBrowser();
    await login(actor, actorId);
    await viewer.waitFor(isStatus("online"));
    const closedAt = Date.now();
    await actor.close(); actor = undefined;
    await viewer.waitFor(isStatus("offline"), STAFF_PRESENCE_TIMEOUT_MS + STAFF_PRESENCE_POLL_MS + 5_000);
    metrics.closedBrowserToObservedOfflineMs = Date.now() - closedAt;
    assert(Number(metrics.closedBrowserToObservedOfflineMs) <= STAFF_PRESENCE_TIMEOUT_MS + STAFF_PRESENCE_POLL_MS + 5_000);
    await writeFile("generated-artifacts/backend-incident/staff-presence-users-offline.jpg", await viewer.screenshot());
    metrics.productionBuiltFrontend = true;
    metrics.disposableDatabase = true;
    await mkdir("generated-artifacts/backend-incident", { recursive: true });
    await writeFile("generated-artifacts/backend-incident/staff-presence-browser.json", JSON.stringify(metrics, null, 2));
    console.log(JSON.stringify(metrics));
  } catch (error) {
    if (viewer) {
      await writeFile("generated-artifacts/backend-incident/staff-presence-browser-failure.jpg", await viewer.screenshot()).catch(() => {});
      console.log("[presence-browser] observer state", await viewer.evaluate(`({
        pathname:location.pathname,
        sidebars:document.querySelectorAll(".ff-neu-sidebar").length,
        indicators:document.querySelectorAll('[data-testid="agent-presence"]').length,
        title:document.title
      })`).catch(() => null));
      console.log("[presence-browser] browser errors", viewer.exceptions);
    }
    throw error;
  } finally {
    await actor?.close();
    await viewer?.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await store.close();
    // The runner disposes the whole database, including fixture-only chat,
    // permissions and dashboard defaults produced by the real application.
    await pool.end();
  }
});
