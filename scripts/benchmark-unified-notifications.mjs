// Two local production frontends; identical fictional APIs; no backend/provider access.
import express from "express";
import path from "node:path";
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const out = "generated-artifacts/unified-notifications";
await mkdir(out, { recursive: true });
const source = await readFile("scripts/verify-carrier-profile-theme.mjs", "utf8");
const fixture = source.slice(source.indexOf("const fixture = ") + 16, source.indexOf("\nawait browser.command")).trim()
  .replace(/;$/, "").replace("if (++samples < 1500)", "if (++samples < 1)");
const servers = [];
const ports = {};
const rows = [];
try {
  for (const [condition, directory] of [["baseline", `${out}/baseline/dist/public`], ["candidate", "dist/public"]]) {
    const app = express(), root = path.resolve(directory);
    app.use(express.static(root));
    app.get("*", (_req, res) => res.sendFile(path.join(root, "index.html")));
    const server = app.listen(0, "0.0.0.0");
    await new Promise(resolve => server.once("listening", resolve));
    ports[condition] = server.address().port;
    servers.push(server);
  }
  for (let round = 0; round < 3; round++) for (const condition of round % 2 ? ["candidate", "baseline"] : ["baseline", "candidate"]) {
    const origin = `http://${process.env.REPLIT_DEV_DOMAIN}:${ports[condition]}`;
    const browser = await presenceBrowser({ origin });
    try {
      await browser.setViewport(1440, 1000);
      await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${fixture})();
        window.__profileReady=null;const observer=new MutationObserver(()=>{if(document.body?.textContent.includes('Profile Information')){
          window.__profileReady=performance.now();observer.disconnect();}});observer.observe(document,{subtree:true,childList:true});` });
      await browser.navigate(origin + "/profile");
      await browser.waitFor("window.__profileReady!==null");
      const readyMs = await browser.evaluate("window.__profileReady");
      const frames = await browser.evaluate(`new Promise(resolve=>{const times=[];let last=performance.now();const sample=now=>{
        times.push(now-last);last=now;window.scrollTo(0,(times.length%50)*12);
        if(times.length<121)requestAnimationFrame(sample);else resolve(times.slice(1));};requestAnimationFrame(sample);})`);
      const navigationMs = await browser.evaluate(`new Promise((resolve,reject)=>{
        const node=document.querySelector('[data-nav-href="/clients"]');if(!node){reject(Error('Missing carrier navigation'));return;}
        const started=performance.now();node.click();const sample=()=>{if(location.pathname==='/clients'&&[...document.querySelectorAll('h1')].some(e=>e.textContent.includes('Accounts'))){
          resolve(performance.now()-started);return;}if(performance.now()-started>15000){reject(Error('Navigation deadline'));return;}requestAnimationFrame(sample);};requestAnimationFrame(sample);})`);
      const resources = await browser.evaluate(`performance.getEntriesByType('resource').filter(r=>/\\.(?:js|css)(?:$|\\?)/.test(r.name))
        .reduce((a,r)=>({requests:a.requests+1,decodedBytes:a.decodedBytes+r.decodedBodySize}),{requests:0,decodedBytes:0})`);
      const sorted = frames.toSorted((a,b)=>a-b);
      assert.equal(browser.exceptions.length, 0);
      rows.push({ condition, round, readyMs, navigationMs, frameMedianMs: sorted[60], frameP95Ms: sorted[114], resources });
    } finally { await browser.close(); }
  }
} finally { for (const server of servers) await new Promise(resolve => server.close(resolve)); }
const median = values => values.toSorted((a,b)=>a-b)[Math.floor(values.length/2)];
const summary = Object.fromEntries(["baseline","candidate"].map(condition=>[condition,Object.fromEntries(
  ["readyMs","navigationMs","frameMedianMs","frameP95Ms"].map(key=>[key,+median(rows.filter(r=>r.condition===condition).map(r=>r[key])).toFixed(2)]))]));
await writeFile(`${out}/performance.json`, JSON.stringify({ methodology: "Three interleaved cold Chromium profiles per condition; local production frontends; identical fictional APIs; 1440x1000; scrolling and sidebar navigation; no backend, real network, provider, or physical-device measurement.", baseline: "b7bbf66", rows, summary }, null, 2));
console.log(JSON.stringify(summary));
