// Local verification only: production-built assets + the existing development
// backend. No production backend, authentication bypass, or stored credentials.
import express from "express";
import http from "node:http";
import path from "node:path";

const port = Number(process.env.FRONTEND_VERIFY_PORT || 4174);
const host = process.env.REPLIT_DEV_DOMAIN;
if (!host) throw Error("A development host is required");
const app = express();
app.use("/api", (req, res) => {
  if (!["GET", "HEAD"].includes(req.method) &&
    !/^\/api\/(?:auth\/(?:login|logout)|staff-presence(?:\/|$))/.test(req.originalUrl)) {
    return res.status(405).json({ message: "Mutating endpoint blocked by the local verification proxy" });
  }
  const headers = { ...req.headers, host, "x-forwarded-proto": "https" };
  const upstream = http.request({ hostname: "127.0.0.1", port: 5000, path: req.originalUrl, method: req.method, headers }, response => {
    res.writeHead(response.statusCode || 502, response.headers);
    response.pipe(res);
  });
  upstream.on("error", () => res.status(502).end("Development backend unavailable"));
  req.pipe(upstream);
});
const assets = path.resolve("dist/public");
app.use(express.static(assets, { setHeaders: res => res.setHeader("Cache-Control", "no-store") }));
app.get("*", (_req, res) => { res.setHeader("Cache-Control", "no-store"); res.sendFile(path.join(assets, "index.html")); });
const server = app.listen(port, "127.0.0.1", () => console.log(`Production-asset verification proxy ready on ${port}; development API only`));
const close = () => server.close(() => process.exit());
process.on("SIGTERM", close);
process.on("SIGINT", close);
setTimeout(close, 15 * 60 * 1000).unref();
