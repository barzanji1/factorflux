// Real UI, fictional API fixtures only. No credentials or provider requests.
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const origin = `http://${process.env.REPLIT_DEV_DOMAIN}:5000`;
const out = "generated-artifacts/unified-notifications";
await mkdir(out, { recursive: true });
const text = await readFile("scripts/verify-carrier-profile-theme.mjs", "utf8");
const fixture = text.slice(text.indexOf("const fixture = ") + 16, text.indexOf("\nawait browser.command")).trim().replace(/;$/, "");
function notificationsFixture() {
  const previous = window.fetch;
  const role = location.pathname.startsWith("/broker") ? "broker" : location.pathname.startsWith("/portal") ? "carrier" : "staff";
  const id = role === "staff" ? "carrier-theme-fixture-admin" : role === "carrier" ? "41" : "51";
  window.__notificationChecks = { calls: [], pushEnabled: true, read: false, acknowledged: false };
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    const path = url.pathname;
    const method = init.method || "GET";
    const state = window.__notificationChecks;
    if (path.includes("/notification-center/")) {
      state.calls.push({ path, method });
      if (path.endsWith("/config")) return Response.json({ principal: `${role}:${id}`, registrationKey: "fictional-session-binding",
        configured: false, deliveryEnabled: false, csrfToken: "fictional-csrf", web: null });
      if (path.endsWith("/read-all") || path.endsWith("/read")) state.read = true;
      if (path.endsWith("/acknowledge")) { state.read = true; state.acknowledged = true; }
      if (path.endsWith("/inbox")) return Response.json({ total: 1, unread: state.read ? 0 : 1, items: [{
        id: 7001, title: "Fictional account update", body: "Fictional document request for interface verification.",
        read: state.read, acknowledgedAt: state.acknowledged ? "2026-12-06T12:00:00Z" : null,
        destination: role === "staff" ? "/profile" : role === "carrier" ? "/portal/notifications" : "/broker/preferences",
      }] });
      if (path.endsWith("/preferences")) {
        if (method === "POST") state.pushEnabled = JSON.parse(init.body).pushEnabled;
        return Response.json({ pushEnabled: state.pushEnabled });
      }
      return Response.json({ success: true });
    }
    if (path === "/api/client/profile") return Response.json({ id: 41, carrierId: 37, companyName: "Fictional Carrier", contactName: "Fictional Representative", email: "fictional@example.invalid" });
    if (path === "/api/client/notifications") return Response.json({ items: [], total: 0, unreadCount: 0, page: 1, pageSize: 15 });
    if (path === "/api/broker/me") return Response.json({ user: { id: 51, brokerId: 5, companyName: "Fictional Broker",
      brokerName: "Fictional Broker", contactName: "Fictional Representative", email: "fictional@example.invalid" }, csrfToken: "fictional-csrf" });
    if (path.endsWith("/sms-preferences")) return Response.json({ consented: false, phone: "", disclosureVersion: "fixture" });
    return previous(input, init);
  };
}
const results = [];
for (const [role, path] of [["staff", "/profile"], ["carrier", "/portal/notifications"], ["broker", "/broker/preferences"]]) {
  for (const [size, width, height] of [["desktop", 1440, 1000], ["mobile", 390, 844]]) {
    const browser = await presenceBrowser({ origin });
    try {
      await browser.setViewport(width, height);
      await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${fixture})();(${notificationsFixture.toString()})();` });
      await browser.navigate(origin + path);
      await browser.waitFor("!!document.querySelector('[aria-label=\"Notification preferences\"]')", 45000);
      const click = async label => {
        await browser.waitFor(`!![...document.querySelectorAll('[aria-label="Notification preferences"] button')].find(e=>e.textContent===${JSON.stringify(label)}&&!e.disabled)`);
        assert(await browser.evaluate(`(()=>{const el=[...document.querySelectorAll('[aria-label="Notification preferences"] button')].find(e=>e.textContent===${JSON.stringify(label)});if(!el)return false;el.click();return true})()`));
      };
      if (role !== "broker") await click("Account inbox");
      await browser.waitFor("document.body.textContent.includes('Fictional account update')");
      await click("Mark all read");
      await click("Acknowledge");
      await browser.waitFor("document.body.textContent.includes('Acknowledged')");
      await browser.waitFor("document.body.textContent.includes('configuration unavailable')");
      assert(await browser.evaluate("!document.body.textContent.includes('Enable device notifications')"));
      await click("Pause account push");
      await click("Resume account push");
      await browser.waitFor("window.__notificationChecks.pushEnabled && document.body.textContent.includes('Pause account push')");
      const geometry = await browser.evaluate(`(()=>{const e=document.querySelector('[aria-label="Notification preferences"]'); e.scrollIntoView({block:'center',behavior:'instant'});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,calls:window.__notificationChecks.calls,
        firebaseResources:performance.getEntriesByType('resource').filter(r=>/ff-push-sw|firebase.*(?:messaging|app)/.test(r.name)).length}})()`);
      assert(geometry.scrollWidth <= width + 1, "No horizontal overflow");
      assert.equal(geometry.firebaseResources, 0, "Unconfigured transport never initializes Firebase or a worker");
      assert.equal(geometry.calls.filter(c => c.path.endsWith("/device")).length, 0, "No device registration or delivery attempted");
      await writeFile(`${out}/${role}-${size}.jpg`, await browser.screenshot());
      assert.equal(browser.exceptions.length, 0);
      results.push({ role, size, ...geometry, exceptions: browser.exceptions.length });
    } finally { await browser.close(); }
  }
}
await writeFile(`${out}/browser-results.json`, JSON.stringify(results, null, 2));
console.log(JSON.stringify({ flows: results.length, errors: 0, providerRequests: 0, horizontalOverflow: false }));
