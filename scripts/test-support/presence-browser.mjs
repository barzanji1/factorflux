import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/** Real Chromium, ephemeral cookie storage, no real credentials or providers. */
export async function presenceBrowser({ origin } = {}) {
  const profile = await mkdtemp(path.join(tmpdir(), "staff-presence-browser-"));
  const browser = spawn("/repl/tools/bin/chromium", [
    "--headless", "--no-sandbox", "--remote-debugging-pipe", "--no-proxy-server",
    ...(origin ? [
      `--host-resolver-rules=MAP ${new URL(origin).hostname} 127.0.0.1`,
      `--unsafely-treat-insecure-origin-as-secure=${origin}`,
    ] : []),
    `--user-data-dir=${profile}`, "--disable-background-networking", "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  let id = 0, sessionId, buffer = "";
  const pending = new Map(), exceptions = [];
  const send = (method, params = {}, attached = true) => new Promise((resolve, reject) => {
    const key = ++id;
    const timer = setTimeout(() => { pending.delete(key); reject(Error(`Browser command timed out: ${method}`)); }, 20_000);
    pending.set(key, { resolve, reject, timer });
    browser.stdio[3].write(JSON.stringify({ id: key, method, params,
      ...(attached ? { sessionId } : {}) }) + "\0");
  });
  browser.stdio[4].setEncoding("utf8");
  browser.stdio[4].on("data", chunk => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf("\0")) !== -1;) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.method === "Runtime.exceptionThrown") {
        exceptions.push(message.params.exceptionDetails.exception?.description?.slice(0, 600) || message.params.exceptionDetails.text);
      }
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        exceptions.push(message.params.args.map(arg => arg.value ?? arg.description ?? "").join(" ").slice(0, 1200));
      }
      const task = pending.get(message.id);
      if (task) {
        pending.delete(message.id); clearTimeout(task.timer);
        if (message.error) task.reject(Error(message.error.message));
        else task.resolve(message.result);
      }
    }
  });
  browser.on("exit", () => {
    for (const task of pending.values()) { clearTimeout(task.timer); task.reject(Error("Browser closed")); }
    pending.clear();
  });
  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  ({ sessionId } = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false));
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  // Never send fixture telemetry or request remote avatars/fonts/providers.
  await send("Network.setBlockedURLs", { urls: ["https://*"] });
  const evaluate = async expression => {
    const value = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert(!value.exceptionDetails, "Browser expression failed");
    return value.result.value;
  };
  return {
    command: send,
    evaluate,
    exceptions,
    setViewport: (width, height) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }),
    navigate: url => send("Page.navigate", { url }),
    screenshot: async () => Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: 75 })).data, "base64"),
    async waitFor(expression, timeout = 20_000) {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        try { if (await evaluate(expression)) return; } catch { /* A navigation can replace its execution context. */ }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      throw Error(`Expected browser state did not arrive: ${expression.slice(0, 180)}`);
    },
    async close() {
      if (browser.exitCode === null) {
        await send("Browser.close", {}, false).catch(() => {});
        if (browser.exitCode === null) {
          await Promise.race([
            new Promise(resolve => browser.once("exit", resolve)),
            new Promise(resolve => setTimeout(() => { browser.kill("SIGKILL"); resolve(); }, 3_000)),
          ]);
        }
      }
      await rm(profile, { recursive: true, force: true });
    },
  };
}
