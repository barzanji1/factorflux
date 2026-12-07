// Isolated UI verification only. Never wire into the app or a production start command.
// Serves the actual production frontend with fictional APIs and no backend connection.
import express from "express";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { communicationsFixture } from "./arctic-communications-fixture.mjs";
const app = express(), root = path.resolve("dist/public");
const source = await readFile("scripts/verify-carrier-profile-theme.mjs", "utf8");
const baseFixture = source.slice(source.indexOf("const fixture = ") + 16, source.indexOf("\nawait browser.command"))
  .trim().replace(/;$/, "").replace("if (++samples < 1500)", "if (++samples < 1)");
app.get("/__communications-fixture.js", (_req, res) => res.type("application/javascript")
  .send(`(${baseFixture})();(${communicationsFixture.toString()})();`));
app.all("/api/*", (_req, res) => res.status(410).json({ message: "Isolated UI fixture: real backend access is disabled." }));
app.use(express.static(root, { index: false }));
app.get("*", async (_req, res) => {
  const html = await readFile(path.join(root, "index.html"), "utf8");
  res.type("html").send(html.replace("<head>", '<head><script src="/__communications-fixture.js"></script>'));
});
app.listen(8080, "0.0.0.0", () => console.log("Isolated fictional communications UI on 8080; no backend/provider access."));
