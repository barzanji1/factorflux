import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
test("all invoice workflow states use the shared token-based strip", () => {
  const page = read("../../pages/invoice-detail.tsx");
  const component = read("./WorkflowStatusStrip.tsx");
  const css = read("./workflow-status-strip.css");
  assert.match(page, /<WorkflowStatusStrip status=\{detail.displayStatus \|\| detail.status/);
  assert.doesNotMatch(page, /bg-\[#dff5f6\]/);
  assert.match(component, /data-ff-surface="workflow"/);
  assert.match(css, /background:var\(--ff-backoffice-panel-raised\)/);
  for (const semantic of ["info-accent","success","warning","danger"])
    assert(css.includes(semantic));
  assert.doesNotMatch(css, /#[\da-f]{3,8}\b|backdrop-filter|animation|box-shadow/i);
});
test("shared focus rules exclude composite containers, not keyboard-operable items", () => {
  const global = read("../../index.css"), staff = read("../../styles/ff-backoffice-controls.css");
  for (const css of [global, staff]) {
    assert.match(css, /:focus-visible:not\(\[data-ff-surface="menu"\]\):not\(\[role="menu"\]\):not\(\[role="listbox"\]\)/);
    assert.doesNotMatch(css, /:focus-visible:not\(\[role="menuitem"\]\)/);
  }
  const primitive = read("../ui/dropdown-menu.tsx");
  assert.match(primitive, /overflow-hidden rounded-xl border.*outline-none/);
  assert.match(primitive, /overflow-y-auto overflow-x-hidden.*outline-none/);
});
