// Guard the actual release output, not Vite's development/HMR rendering.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
const root = process.argv[2] || "dist/public";
const html = await readFile(`${root}/index.html`, "utf8");
const files = await readdir(`${root}/assets`);
const appFiles = files.filter(file => /^App-[\w-]+\.js$/.test(file));
assert.equal(appFiles.length, 1, "Build a single fresh staff entry before checking navigation");
const app = await readFile(`${root}/assets/${appFiles[0]}`, "utf8");
assert.ok(app.includes("ff-neu-root ff-financial-dashboard-shell ff-institutional-root"),
  "Staff entry must retain a single unconditional Neon Glass shell");
assert.ok(!app.includes("data-navigation-pending"),
  "Release still contains the retired full-page navigation overlay");
assert.ok(!app.includes("ff-loading-navigation-pending__content"),
  "Release still contains the retired navigation skeleton renderer");
const theme = html.indexOf("dataset.theme");
const entry = html.search(/<script[^>]+type="module"/);
assert.ok(theme >= 0 && entry > theme, "Saved theme must initialize before the entry module");
let host = false;
for (const file of files.filter(file => file.endsWith(".js"))) {
  const text = await readFile(`${root}/assets/${file}`, "utf8");
  if (text.includes("data-staff-frame")) { host = true; break; }
}
assert.ok(host, "Release must include the persistent authenticated shell host");
console.log(JSON.stringify({ staffEntry: appFiles[0], permanentShell: true,
  legacyNavigationOverlay: false, preEntryThemeInitialization: true }));
