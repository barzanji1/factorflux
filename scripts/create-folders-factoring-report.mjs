import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const root = "generated-artifacts/folders-factoring";
const evidence = JSON.parse(await readFile(`${root}/verification.json`, "utf8"));
const escape = text => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const checkpoint = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
const image = async (file, label) => `<figure><img loading="lazy" src="data:image/jpeg;base64,${(await readFile(file)).toString("base64")}" alt="${escape(label)}"><figcaption>${escape(label)}</figcaption></figure>`;
const panels = await Promise.all([
  [`${root}/factoring-baseline-desktop.jpg`, "Before — existing Factoring page"],
  [`${root}/factoring-candidate-desktop.jpg`, "After — new financial section below the unchanged queue"],
  ["generated-artifacts/backend-incident/document-folders-before-grid.jpg", "Before — folder browser"],
  ["generated-artifacts/backend-incident/document-folders-after-grid.jpg", "After — folder browser with folder moves"],
  ["generated-artifacts/backend-incident/document-folders-after-nested.jpg", "After — persisted nested folders and breadcrumbs"],
  ["generated-artifacts/backend-incident/document-folders-after-mobile.jpg", "Phone — folder browser"],
  [`${root}/factoring-arctic-teal-1440.jpg`, "Arctic Teal — desktop"],
  [`${root}/factoring-rose-pink-1024.jpg`, "Rose Pink — tablet"],
  [`${root}/factoring-ember-orange-390.jpg`, "Ember Orange — phone"],
  [`${root}/factoring-crimson-red-1440.jpg`, "Crimson Red — desktop"],
].map(([file, label]) => image(file, label)));
const { baseline: before, candidate: after } = evidence.summary;
const metrics = [
  ["Queue structure visible", before.readyMs, after.readyMs],
  ["Row-selection response", before.selectionMs, after.selectionMs],
  ["Sidebar navigation", before.navigationMs, after.navigationMs],
  ["Scrolling median frame", before.frameMedianMs, after.frameMedianMs],
  ["Scrolling P95 frame", before.frameP95Ms, after.frameP95Ms],
].map(([name, a, b]) => `<tr><th>${name}</th><td>${a.toFixed(1)} ms</td><td>${b.toFixed(1)} ms</td></tr>`).join("");
await writeFile(`${root}/comparison.html`, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FactorFlux — folder repair and financial panels</title>
<style>*{box-sizing:border-box}body{margin:0;background:#091a29;color:#dfe9ef;font:15px/1.6 system-ui,sans-serif}main{max-width:1350px;margin:auto;padding:32px 22px}h1{font-size:30px;line-height:1.2}h2{margin-top:34px;font-size:22px}p,li{color:#b9c9d5}strong,th{color:#e7f1f5}code{color:#79d8d3}a{color:#79d8d3}.note{padding:16px 20px;border:1px solid #385167;background:#12293b;border-radius:7px}.gallery{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}figure{margin:0;padding:10px;border:1px solid #30485c;border-radius:7px;background:#102536}img{display:block;width:100%;height:470px;object-fit:contain;background:#071724}figcaption{padding:10px 3px;color:#c2d5e1}table{border-collapse:collapse;width:100%;max-width:850px}th,td{padding:11px;text-align:left;border-bottom:1px solid #30485c}th{font-weight:600}small{color:#a1b9c9}@media(max-width:750px){.gallery{grid-template-columns:1fr}main{padding:22px 14px}img{height:430px}}</style>
<main><small>FactorFlux · Local verification · Checkpoint ${escape(checkpoint)}</small>
<h1>Document folders repaired.<br>Factoring financial panels implemented.</h1>
<p>Before/after screenshots use fictional customer and financial fixtures. No production data was changed, no notifications or SMS were sent, and nothing was deployed.</p>
<div class="note"><strong>Production folder blocker confirmed:</strong> Railway is missing <code>document_folders</code> and <code>document_folder_items</code>. Prepared and validated <code>0090_document_folder_hierarchy.sql</code>; applied to development only. Explicit approval is still required for production.</div>
<h2>Implemented</h2><ul><li>Root and nested folder creation, breadcrumbs, rename, folder/document moves, refresh persistence, permission enforcement, and actionable errors.</li>
<li>Funded-volume cylinders, actual funding/collection areas, count-based status donut, shared segmented aging, and reconciled broker exposure.</li>
<li>Earned-fee revenue remains explicitly unavailable: invoice volume and assessed fees are not fabricated earnings.</li>
<li>All four accents, semantic aging colors, real pointer tooltips, responsive layouts, empty/error states, and retry recovery.</li></ul>
<h2>Controlled production-frontend comparison</h2><table><thead><tr><th>Metric</th><th>Before</th><th>After</th></tr></thead><tbody>${metrics}</tbody></table>
<p>Chart scrolling: ${after.chartFrames.medianMs.toFixed(1)} ms median, ${after.chartFrames.p95Ms.toFixed(1)} ms P95. Approximately 60 FPS. Three interleaved sessions per build; small samples are not proof of a speed increase.</p>
<p>Steady-state sampling began at ${(before.settledMs / 1000).toFixed(2)} s before and ${(after.settledMs / 1000).toFixed(2)} s after. This includes automation, font readiness, waiting for all chart SVGs and a fixed settling period. The added below-queue initialization is separate from first visible queue content and is not a production latency measurement.</p>
<p><strong>Checks:</strong> 833 regression tests passed; TypeScript and production build passed. Database-backed folder interactions and financial aggregation/authorization tests passed. Real production authenticated sessions and physical devices were not tested.</p>
<h2>Before/after and responsive screenshots</h2><div class="gallery">${panels.join("")}</div>
<h2>Verified financial definitions</h2><p>Funded volume uses invoice face values dated by funding. Collections use actual applied cash, never closed statuses or write-offs. Aging uses positive open funded/held receivables and Denver funding-age buckets. Broker exposure reconciles with the same AR totals. Status distribution uses invoice counts consistently. Employee financial ownership scope is enforced on the server. Periods cover six UTC months, including the current partial month.</p>
<h2>Remaining approvals</h2><ol><li>Apply the prepared folder migration to Railway only after explicit approval.</li><li>Approve an earned-fee recognition policy and authoritative booking source before enabling revenue figures.</li></ol>
<p>Tasks #113 and #133 were not requeued or modified.</p></main></html>`);
console.log(`${root}/comparison.html`);
