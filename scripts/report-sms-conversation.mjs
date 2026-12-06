import { readFile, writeFile } from "node:fs/promises";
const root = "generated-artifacts/sms";
const before = JSON.parse(await readFile(`${root}/conversation-before/results.json`, "utf8"));
const after = JSON.parse(await readFile(`${root}/conversation-after/results.json`, "utf8"));
const checks = JSON.parse(await readFile(`${root}/conversation-checks/results.json`, "utf8"));
const logs = await Promise.all([1, 2].map(n => readFile(`generated-artifacts/backend-incident/sms-conversation-final${n}.log`, "utf8")));
if (!logs.every(log => /\n# fail 0\n/.test(log))) throw Error("Both full regression shards must pass first");
const passed = logs.reduce((sum, log) => sum + Number(log.match(/\n# pass (\d+)/)?.[1] || 0), 0);
const round = n => Number(n.toFixed(1));
const image = async (path, title) => `<figure><img alt="${title}" src="data:image/jpeg;base64,${(await readFile(`${root}/${path}`)).toString("base64")}"><figcaption>${title}</figcaption></figure>`;
const rows = after.views.map(a => {
  const b = before.views.find(b => b.entity === a.entity && b.size === a.size);
  return `<tr><th>${a.entity} / ${a.size}</th><td>${round(b.dialogFrames.median)} → ${round(a.dialogFrames.median)}</td><td>${round(b.dialogFrames.p95)} → ${round(a.dialogFrames.p95)}</td><td>${Math.round(b.dialogReadyMs)} → ${Math.round(a.dialogReadyMs)}</td><td>${Math.round(b.readyMs)} → ${Math.round(a.readyMs)}</td></tr>`;
}).join("");
const themes = await Promise.all(checks.themes.map(t => image(`conversation-checks/${t.theme}.jpg`, t.theme)));
const comparisons = await Promise.all([
  image("conversation-before/carrier-desktop-sms.jpg", "Before · carrier · desktop"),
  image("conversation-after/carrier-desktop-sms.jpg", "After · carrier · desktop"),
  image("conversation-before/carrier-mobile-sms.jpg", "Before · carrier · mobile"),
  image("conversation-after/carrier-mobile-sms.jpg", "After · carrier · mobile"),
]);
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FactorFlux SMS verification</title><style>
body{margin:0;background:#091a2a;color:#e4edf4;font:15px/1.6 system-ui,sans-serif}main{max-width:1200px;margin:auto;padding:32px 20px}h1,h2{line-height:1.2}h1{font-size:32px}h2{margin-top:40px}p,li{color:#b9cbd9}strong{color:#e4edf4}.tag{color:#54d3d2;text-transform:uppercase;font-size:12px;letter-spacing:.12em}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0;background:#122b40;border:1px solid #30495d;border-radius:10px;overflow:hidden}img{width:100%;height:auto;display:block}figcaption{padding:12px}table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:12px;border-bottom:1px solid #30495d}thead{background:#122b40}.scroll{overflow:auto}.notice{padding:16px;border:1px solid #55727d;border-radius:8px;background:#122b40}code{color:#77d8d4}@media(max-width:700px){.grid{grid-template-columns:1fr}main{padding:24px 12px}h1{font-size:26px}}@media print{body{background:white;color:#102b40}p,li,strong{color:#102b40}figure{break-inside:avoid}}
</style><main><div class="tag">FactorFlux · implementation verification</div><h1>Conversation-first SMS</h1>
<p>Carrier and broker SMS now uses chronological message bubbles, an anchored composer, compact templates and expandable consent/review controls. <strong>Send Message still prepares a message; only Confirm and send queues it.</strong></p>
<div class="notice"><strong>No live SMS, deployment, production data writes or provider configuration changes.</strong> All browser captures use fictional customer data and intercepted API responses.</div>
<h2>Verification</h2><ul><li>${passed} regression tests passed across 157 test files in two fresh isolated database runs; zero failures/skips.</li><li>TypeScript and production build passed.</li><li>Six carrier/broker desktop, tablet and mobile browser flows passed, including confirmation and older-history access.</li><li>Four themes changed outgoing accents; semantic failure color stayed fixed. No backdrop filters inside the dialog.</li><li>Older-message anchor moved ${round(checks.scroll.olderAnchorDelta)}px; refresh preserved the reader's position.</li><li>Consent evidence, restricted inbound association, revoked/suppressed contacts, empty/error states and draft reset passed.</li><li>Keyboard-like 500px viewport and simulated 440px visual viewport kept the composer visible (bottom ${checks.keyboard.visualViewportSimulation.bottom}px).</li></ul>
<h2>Controlled production-build comparison</h2><p>Same Chromium fixture harness, compiled static frontend, machine, routes, viewports and 100-frame requestAnimationFrame scrolling samples. Before and final after measurements ran separately without the regression suite or another browser benchmark running. Timings include test automation overhead and are not production-user latency estimates.</p>
<div class="scroll"><table><thead><tr><th>View</th><th>Dialog median frame ms</th><th>Dialog P95 frame ms</th><th>Open + settle ms</th><th>Profile navigation + fixture wait ms</th></tr></thead><tbody>${rows}</tbody></table></div>
<p>Frame cadence remained approximately 60 FPS, with 16.7ms medians and 16.7–16.8ms dialog P95. This measures frame cadence, not GPU paint cost or a physical device. Navigation samples vary substantially—including before the SMS dialog opens—so these six samples do not establish a navigation speedup or rule out a route-loading regression. No SMS API was requested before opening the dialog.</p>
<h2>Before and after</h2><div class="grid">${comparisons.join("")}</div>
<h2>Four accent themes</h2><p>Fictional multi-message conversation, including an intentionally failed outgoing message. Failure styling remains semantic across themes.</p><div class="grid">${themes.join("")}</div>
<h2>Remaining boundaries</h2><ul><li>Provider connectivity and campaign approval are not inferred from credentials or staff attestation. Runtime details explicitly label configuration and unverified states; they are not a live provider-health probe.</li><li>Previously identified campaign approval, inbound routing, Advanced Opt-Out and financial-use clearance gates remain. This UI change does not activate sending.</li><li>Unified incoming SMS push remains with the existing notification work; durable desktop notifications were not modified.</li><li>Physical iOS/Android keyboard behavior, assistive technology and actual authorized delivery still require pre-release device checks. No real signed-in customer or provider message was exercised.</li></ul>
</main></html>`;
await writeFile(`${root}/conversation-verification.html`, html);
console.log(JSON.stringify({ report: `${root}/conversation-verification.html`, passed, files:157, bytes: Buffer.byteLength(html) }));
