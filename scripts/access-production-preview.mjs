// Temporary local production-frontend verification. No deployment or startup jobs.
import express from "express";
import http from "node:http";
import path from "node:path";
const app = express();
const root = path.resolve(process.argv[2] || "dist/public"), port = Number(process.argv[3] || 3000);
app.use("/api", (req, res) => {
  const upstream = http.request({ hostname: "127.0.0.1", port: 5000, path: req.originalUrl,
    method: req.method, headers: { ...req.headers, host: req.get("host") } }, response => {
    res.writeHead(response.statusCode || 502, response.headers);
    response.pipe(res);
  });
  upstream.on("error", () => res.status(502).end());
  req.pipe(upstream);
});
app.use(express.static(root));
app.get("*", (_req, res) => res.sendFile(path.join(root, "index.html")));
app.listen(port, "0.0.0.0", () => console.log(`Local compiled frontend ready on ${port}`));
