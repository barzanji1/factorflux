import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const out = "generated-artifacts/chat-earl";
const performance = JSON.parse(await readFile(`${out}/performance.json`, "utf8"));
const ui = JSON.parse(await readFile(`${out}/ui-verification.json`, "utf8"));
const checkpoint = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
const escape = value => String(value).replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
async function image(file, label) {
  const data = (await readFile(file)).toString("base64");
  return `<figure><button class="picture" aria-label="Enlarge ${escape(label)}"><img loading="lazy" src="data:image/jpeg;base64,${data}" alt="${escape(label)}"></button><figcaption>${escape(label)}</figcaption></figure>`;
}
const comparisons = [];
for (const page of ["chat", "earl"]) for (const size of ["desktop","tablet","mobile"]) {
  comparisons.push(`<h3>${page === "chat" ? "Team Chat" : "Earl"} · ${size}</h3><div class="comparison">${
    await image(`${out}/baseline-${page}-${size}.jpg`, `Before · ${page} · ${size}`)}${
    await image(`${out}/candidate-${page}-${size}.jpg`, `After · ${page} · ${size}`)}</div>`);
}
const themes = [];
for (const theme of ["arctic-teal","rose-pink","ember-orange","crimson-red"]) {
  themes.push(`<h3>${escape(theme)}</h3><div class="comparison">${await image(`${out}/candidate-chat-${theme}.jpg`, `Team Chat · ${theme}`)}${await image(`${out}/candidate-earl-${theme}.jpg`, `Earl · ${theme}`)}</div>`);
}
const measurements = [
  ["Scroll median","median"], ["Scroll P95","p95"], ["Typing median","typingMedianMs"],
  ["Typing P95","typingP95Ms"], ["Sidebar navigation","navigationMs"], ["Cold route ready","readyMs"],
];
const rows = ["chat","earl"].flatMap(page => measurements.map(([label,key]) => {
  const before = performance.summary[`${page}-baseline`][key], after = performance.summary[`${page}-candidate`][key];
  return `<tr><th>${page === "chat" ? "Chat" : "Earl"}</th><td>${label}</td><td>${before.toFixed(1)} ms</td><td>${after.toFixed(1)} ms</td><td>${after >= before ? "+" : ""}${(after-before).toFixed(1)} ms</td></tr>`;
})).join("");
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FactorFlux — Arctic communications verification</title>
<style>body{margin:0;background:#091827;color:#e4edf4;font:15px/1.6 system-ui,sans-serif}main{max-width:1280px;margin:auto;padding:30px 22px}h1{line-height:1.2}h2{margin-top:40px;color:#72d5d4}h3{margin-top:28px}p,li{max-width:100ch;color:#b8cbd9}.notice{padding:18px;border:1px solid #78633c;background:#28271f;border-radius:10px}.comparison{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}figure{margin:0;background:#10283a;border:1px solid #304a5f;border-radius:10px;overflow:hidden}.picture{display:block;width:100%;padding:0;border:0;background:transparent;cursor:zoom-in}img{display:block;width:100%;height:auto}figcaption{padding:10px 14px;font-size:13px;color:#bad0df}.table{overflow-x:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{padding:10px;border-bottom:1px solid #2b4356;text-align:left;white-space:nowrap}code{color:#75dbd5}dialog{max-width:96vw;max-height:96vh;padding:8px;background:#0b1c2b;border:1px solid #476276}dialog img{max-height:86vh;width:auto;max-width:92vw;object-fit:contain}dialog button{padding:10px 18px;background:#54d3d2;border:0;border-radius:5px;cursor:pointer}dialog::backdrop{background:#000b}@media(max-width:760px){.comparison{grid-template-columns:1fr}main{padding:20px 12px}}</style>
<main><h1>FactorFlux Arctic Communications &amp; Intelligence</h1><p>Implementation and verification report · checkpoint <code>${escape(checkpoint)}</code> · no deployment.</p>
<div class="notice"><strong>Performance acceptance is not fully met.</strong><p>Chat's measured scroll and typing tails improved, but inherited stalls remain. Cold route readiness was slower, and Earl's typing P95 increased by one frame. These are workspace Chromium measurements, not a claim of sustained 60 FPS on customer devices.</p></div>
<h2>Implemented</h2><ul><li>Scoped navy/metallic Chat surfaces, separate channels and direct messages, real-data previews, actual presence, unread marks, local searches, compact noticeboard, grouped messages and integrated composer.</li><li>Earl's static metallic FactorFlux diamond, local-time authenticated greeting, four operational prompts, financial HTML tables, existing record cards and truthful pending status.</li><li>Collapsible visit-only history, separate drafts, identity-scoped remounting and stripped archived approval tokens. Existing confirmation dialogs and backend action endpoints remain in use.</li><li>All four accent themes; no global theme, authentication, financial, notification, Documents or Factoring code changes. No new polling, blur, third-party packages or background AI calls.</li></ul>
<h2>Verification</h2><ul><li>839 isolated regression tests passed across 159 files; six focused presentation/security helper tests passed.</li><li>TypeScript check and production build passed. Existing large-bundle warnings remain.</li><li>${ui.checks.length} Chromium workflow/layout checks passed, including real pointer/keyboard message sending, editing/deleting, replies, drafts and explicit Earl approval.</li><li>Desktop 1440×1000, tablet 1024×768, mobile 390×844 and keyboard-sized 390×540; no page overflow or unusable composer in checked views.</li><li>No browser exceptions in the completed scripted checks. Existing development log warnings are not represented as production-build failures.</li></ul>
<h2>Controlled production-build measurements</h2><p>${escape(performance.methodology)} Baseline checkpoint: <code>${escape(performance.baselineCheckpoint)}</code>. Values are medians of three runs, including per-run P95 values; differences are descriptive, not statistical significance tests.</p>
<div class="table"><table><thead><tr><th>Page</th><th>Metric</th><th>Before</th><th>After</th><th>Difference</th></tr></thead><tbody>${rows}</tbody></table></div>
<p>Chat long tasks during the scroll sample: ${performance.summary["chat-baseline"].longTasks} → ${performance.summary["chat-candidate"].longTasks}. Earl: ${performance.summary["earl-baseline"].longTasks} → ${performance.summary["earl-candidate"].longTasks}. API request totals were Chat ${performance.summary["chat-baseline"].requests} → ${performance.summary["chat-candidate"].requests}, Earl ${performance.summary["earl-baseline"].requests} → ${performance.summary["earl-candidate"].requests}; these counts describe each measured journey, not provider usage.</p>
<h2>Remaining limits</h2><ul><li>Further profiling is required before accepting a strict no-regression/60-FPS target, especially inherited Chat stalls, cold loading and Earl typing tail latency. No production performance guarantee is made.</li><li>History is in memory for this visit, not saved across reloads or devices. A secure persistent history service is outside this presentation change.</li><li>Unsupported calls, uploads, pinning and reaction services were not fabricated. Existing supported GIFs, emoji, inline replies, message editing/deletion and announcement controls were retained.</li>${ui.limitations.map(value=>`<li>${escape(value)}</li>`).join("")}<li>No live Claude, SMS or notification delivery tests; no production data changes, push or deployment.</li></ul>
<h2>Before and after</h2><p>All customer/staff identities and financial content in these screenshots are fictional fixtures. Click any image to enlarge.</p>${comparisons.join("")}
<h2>Four accent themes</h2>${themes.join("")}
<h2>Completed browser checks</h2><ol>${ui.checks.map(value=>`<li>${escape(value)}</li>`).join("")}</ol></main>
<dialog id="viewer"><button type="button">Close image</button><img alt="Enlarged verification screenshot"></dialog><script>const viewer=document.getElementById('viewer');document.querySelectorAll('.picture').forEach(button=>button.addEventListener('click',()=>{viewer.querySelector('img').src=button.querySelector('img').src;viewer.showModal()}));viewer.querySelector('button').addEventListener('click',()=>viewer.close());</script></html>`;
await writeFile(`${out}/arctic-communications-report.html`, html);
console.log(JSON.stringify({report:`${out}/arctic-communications-report.html`,checkpoint,screenshots:performance.screenshots.length,checks:ui.checks.length}));
