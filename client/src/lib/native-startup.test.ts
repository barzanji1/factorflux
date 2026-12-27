import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { clearSharedFiles } from "./native-files";
import { isFirstScreenReady, SPLASH_WAIT_LIMIT_MS } from "./native-splash";
import config from "../../../capacitor.config";

const root = (text: string, pending = false) => ({ textContent: text, querySelector: () => pending ? {} as Element : null });

test("splash stays for loading states and empty renders, not for a real screen", () => {
  assert.equal(isFirstScreenReady(root("FactorFlux", true)), false);
  assert.equal(isFirstScreenReady(root("  ")), false);
  assert.equal(isFirstScreenReady(root("Welcome to FactorFlux")), true);
});

test("native splash fallback is later than the app's own limit", () => {
  assert.ok((config.plugins?.SplashScreen?.launchShowDuration as number) > SPLASH_WAIT_LIMIT_MS);
});

test("shared-files cleanup skips a missing folder and removes an existing one", async () => {
  let removed = 0;
  const cache = (names: string[] | null) => ({
    readdir: async () => { if (!names) throw new Error("unavailable"); return { files: names.map(name => ({ name })) }; },
    rmdir: async () => { removed++; if (!names) throw new Error("Folder does not exist"); },
  }) as unknown as Parameters<typeof clearSharedFiles>[0];
  await clearSharedFiles(cache([])); assert.equal(removed, 0);
  await clearSharedFiles(cache(["shared-files"])); assert.equal(removed, 1);
  await clearSharedFiles(cache(null)); assert.equal(removed, 2); // listing failed: still try
});

test("Firebase is configured once at launch, without first asking for the missing app", () => {
  const code = readFileSync("ios/App/App/AppDelegate.swift", "utf8").replace(/\/\/.*$/gm, "");
  assert.match(code, /didFinishLaunchingWithOptions[^{]*\{\s*FirebaseApp\.configure\(\)\s*return true/);
  assert.equal(code.match(/FirebaseApp\.configure\(\)/g)?.length, 1);
  // app() and allApps both log an error while nothing is configured.
  assert.doesNotMatch(code, /FirebaseApp\.(app\(|allApps)/);
});
