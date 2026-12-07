import { build } from "esbuild";
await build({
  entryPoints: ["client/src/lib/push-service-worker.ts"],
  outfile: process.argv[2] || "client/public/ff-push-sw.js",
  bundle: true, minify: true, format: "iife", platform: "browser", target: "es2020",
});
