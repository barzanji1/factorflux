import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { cn } from "../../lib/utils";

function components(status: "online" | "offline" | "unknown", staffScope = true) {
  const exports: any = {};
  const source = readFileSync("client/src/components/staff/AgentPresence.tsx", "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  vm.runInNewContext(compiled, { exports, require(name: string) {
    if (name === "react/jsx-runtime") return jsxRuntime;
    if (name === "@/lib/utils") return { cn };
    if (name === "@/hooks/useStaffPresence") return {
      useAgentPresence: () => status, useHasStaffPresence: () => staffScope,
    };
    throw Error(`Unexpected indicator dependency: ${name}`);
  } });
  return exports;
}

test("shared presence indicator renders accessible, print-hidden, non-live states from the provider", () => {
  for (const [status, label, color] of [
    ["online", "Online", "--ff-backoffice-success"],
    ["offline", "Offline", "--ff-backoffice-muted"],
    ["unknown", "Status unavailable", "--ff-backoffice-line-strong"],
  ] as const) {
    const { AgentPresence } = components(status);
    const html = renderToStaticMarkup(React.createElement(AgentPresence, { userId: "fictional-staff" }));
    assert(html.includes(`data-presence-status="${status}"`));
    assert(html.includes('data-agent-id="fictional-staff"'));
    assert(html.includes(`aria-label="${label}"`));
    assert(html.includes(`>${label}</span>`));
    assert(html.includes(color));
    assert(html.includes("print:hidden"));
    assert(html.includes('role="img"'));
    assert.doesNotMatch(html, /aria-live="(?:polite|assertive)"|role="status"/);
  }
});

test("name wrappers preserve identity text; unknown identities and public portal scopes never fabricate staff status", () => {
  const { StaffName, AgentPresence } = components("online");
  const name = renderToStaticMarkup(React.createElement(StaffName, {
    userId: "staff-id", children: "Fictional Staff Member",
  }));
  assert(name.includes("Fictional Staff Member"));
  assert(name.includes('data-agent-id="staff-id"'));
  assert(name.includes("print:inline"));
  assert.equal(renderToStaticMarkup(React.createElement(AgentPresence, { userId: null })), "");
  assert.equal(renderToStaticMarkup(React.createElement(AgentPresence, { userId: "" })), "");
  const publicScope = components("online", false);
  assert.equal(renderToStaticMarkup(React.createElement(publicScope.AgentPresence, { userId: "staff-id" })), "");
});

test("presence displays share the shell tracker rather than adding requests to each name", () => {
  const source = readFileSync("client/src/components/staff/AgentPresence.tsx", "utf8");
  assert.doesNotMatch(source, /\bfetch\s*\(|useQuery\s*\(|setInterval\s*\(|setTimeout\s*\(/);
  const app = readFileSync("client/src/App.tsx", "utf8");
  assert.equal((app.match(/<StaffPresenceProvider>/g) ?? []).length, 1);
  assert.match(app, /<StaffPresenceProvider>[\s\S]*?<StaffSidebarHost[\s\S]*?<\/StaffPresenceProvider>/);
  const routes = readFileSync("server/routes.ts", "utf8");
  assert.match(routes, /\["\/api\/staff-presence",\s*"all_authenticated"\]/);
  assert.match(routes, /\(req\.session as any\)\.user = sessionUser;\s*markStaffSessionOnline\(req\.session\)/);
});

test("sidebar profile uses live presence without the old always-green decorative dot", () => {
  const sidebar = readFileSync("client/src/components/layout/sidebar.tsx", "utf8");
  const profile = sidebar.slice(sidebar.indexOf("{/* User */}"), sidebar.indexOf("{/* Nav */}"));
  assert.equal((profile.match(/<StaffName\b/g) ?? []).length, 1);
  assert.match(profile, /<StaffName userId=\{user\.id\} showPresenceLabel=\{false\}/);
  assert.doesNotMatch(profile, /rounded-full bg-\[var\(--ff-backoffice-cyan\)\]/);
});
