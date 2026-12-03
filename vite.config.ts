import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { performanceReport } from "./scripts/vite-performance-report";
import { deduplicateUiAliases } from "./scripts/vite-deduplicate-ui";

export default defineConfig({
  plugins: [
    react(),
    performanceReport(),
    ...(process.env.NODE_ENV !== "production"
      ? [(await import("@replit/vite-plugin-runtime-error-modal")).default()]
      : []),
    ...(process.env.NODE_ENV !== "production" &&
    process.env.REPL_ID !== undefined
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer(),
          ),
        ]
      : []),
  ],
  resolve: {
    dedupe: ["react", "react-dom", "@tanstack/react-query"],
    alias: {
      ...deduplicateUiAliases(),
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  root: path.resolve(import.meta.dirname, "client"),
  build: {
    // Preserve Vite 5's browser support instead of adopting newer defaults.
    target: ["es2020", "edge88", "firefox78", "chrome87", "safari14"],
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:5000",
        changeOrigin: true,
      },
      "/uploads": {
        target: "http://127.0.0.1:5000",
        changeOrigin: true,
      },
    },
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});