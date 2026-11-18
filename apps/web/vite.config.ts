import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

// Static SPA: replay mode works without a node (Vercel). Only VITE_* env vars reach the bundle,
// and none of them is a secret (the LLM key lives only in apps/agent-server).
export default defineConfig({
  // "/" locally and on Vercel; "/Substrate/" on GitHub Pages (set by .github/workflows/pages.yml)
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
