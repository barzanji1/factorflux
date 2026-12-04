import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import postcss from "postcss";
import { GATEWAY_EXIT_MS } from "./login-gateway";

const read = (path: string) => readFileSync(path, "utf8");
const css = read("client/src/pages/login-gateway.css");
const source = read("client/src/lib/login-gateway.ts");

test("gateway exit budget stays below 400ms and animates only transform/opacity", () => {
  assert(GATEWAY_EXIT_MS < 400);
  assert.match(css, new RegExp(`transform ${GATEWAY_EXIT_MS}ms`));
  postcss.parse(css).walkAtRules("keyframes", frames => {
    frames.walkDecls(declaration => assert(["opacity", "transform"].includes(declaration.prop)));
  });
});

test("gateway prepares against authorized shell readiness, not analytics or a minimum timer", () => {
  assert.match(source, /MutationObserver/);
  assert.match(source, /data-dashboard-loading/);
  assert.match(source, /data-login-gateway-ready/);
  assert.doesNotMatch(source, /querySelectorAll\("\.recharts/);
  assert.match(source, /getBoundingClientRect\(\)\.height/);
  assert.doesNotMatch(source, /setTimeout\([^,]*inspect/);
  assert.match(source, /cancelAnimationFrame/);
  assert.match(source, /observer\.disconnect/);
});

test("credential-free material copies remove controls and remap SVG IDs", () => {
  assert.match(source, /querySelectorAll\("input,textarea,select"\)/);
  assert.match(source, /control\.replaceWith\(visual\)/);
  assert.match(source, /definitions\.set\(id, next\)/);
  assert.match(source, /copy\.inert = true/);
  assert.match(source, /aria-hidden/);
});

test("the current gateway replaces the old full-window fade and supports reduced motion", () => {
  assert.doesNotMatch(read("client/src/lib/seamless-navigation.tsx"), /startViewTransition/);
  assert.doesNotMatch(read("client/src/styles/navigation-transitions.css"), /650ms/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(source, /reduced\.matches/);
  assert.match(source, /reduced\.addEventListener\("change"/);
});

test("login only creates the exit gateway after successful authentication and prepared code", () => {
  const login = read("client/src/pages/login.tsx");
  assert(login.indexOf("if (success)") < login.indexOf("prepareLoginGateway(mainRef.current"));
  assert(login.indexOf("const prepared = await destination") < login.indexOf("prepareLoginGateway(mainRef.current"));
  assert.match(login, /finally[\s\S]*stopIllumination\.current/);
});
