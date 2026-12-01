import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

// Static SPA: replay mode works without a node (Vercel). Only VITE_* env vars reach the bundle,
// and none of them is a secret (the LLM key lives only in apps/agent-server).
export default defineConfig({
  // "/" locally and on Vercel; "./" on GitHub Pages (set by .github/workflows/pages.yml), so the same build works
  // at /Substrate/ and at a custom domain's root (views are query parameters, so every page loads from the root)
  base: process.env.VITE_BASE ?? "/",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@adh": path.resolve(__dirname, "../../packages/adherence/src"),
    },
  },
  envPrefix: "VITE_",
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 1500 },
});
