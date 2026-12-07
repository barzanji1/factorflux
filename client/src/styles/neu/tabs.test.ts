import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const css=readFileSync("client/src/styles/neu/tabs.css","utf8");
const reports=readFileSync("client/src/pages/reports.tsx","utf8");
test("shared navigation chips remain intrinsic-sized and horizontally scrollable",()=>{
  assert.match(css,/width:\s*fit-content/);assert.match(css,/max-width:\s*100%/);
  assert.doesNotMatch(css,/(?<!max-)width:\s*100%/);
  assert.match(css,/flex:\s*0 0 auto/);assert.match(css,/flex-wrap:\s*nowrap/);
  assert.match(css,/overflow-x:\s*auto/);assert.match(css,/padding:\s*8px/);
});
test("chip feedback preserves fixed borders, press depth, keyboard focus and reduced motion",()=>{
  assert.match(css,/scale\(\.97\)/);assert.match(css,/inset 0 2px 4px/);
  assert.match(css,/border:\s*1px solid/);assert.match(css,/125ms/);
  assert.match(css,/:focus-visible/);assert.match(css,/prefers-reduced-motion:\s*reduce/);
  assert.match(css,/transition:\s*none/);assert.doesNotMatch(css,/filter:|setTimeout|animation:/);
});
test("Reports derives selection from the URL and preserves unrelated search parameters",()=>{
  const main=reports.slice(reports.indexOf("export default function Reports"));
  assert.match(main,/useSearch\(\)/);assert.match(main,/const activeTab: TabId = validTab \?\? "global"/);
  assert.doesNotMatch(main,/useState|setActiveTab|setTimeout/);
  assert.match(main,/new URLSearchParams\(routeSearch\)/);assert.match(main,/params\.set\("tab", nextTab\)/);
  assert.match(main,/setLocation\(/);
  for(const id of ["global","aging","agent","agent-performance","broker","carrier","carrier-ar","chargeback","daily-ar","monthly"])
    assert(reports.includes(`id: "${id}"`));
});
