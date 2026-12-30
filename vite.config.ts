import { licenseText } from "./scripts/licenses.ts";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  base: process.env.VITE_BASE || "/",
  plugins: [
    react(),
    {
      name: "purplepay-licenses",
      apply: "build",
      generateBundle(_, bundle) {
        const modules = Object.values(bundle).flatMap((file) =>
          file.type === "chunk" ? Object.keys(file.modules) : [],
        );
        this.emitFile({
          type: "asset",
          fileName: "THIRD_PARTY_LICENSES.txt",
          source: licenseText(modules),
        });
      },
    },
  ],
  build: {
    // Even the smallest font subsets must satisfy the live font-src 'self' policy.
    assetsInlineLimit: (path) => (/\.woff2?$/i.test(path) ? false : undefined),
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (
            id.includes("/node_modules/react/") ||
            id.includes("/node_modules/react-dom/") ||
            id.includes("/node_modules/scheduler/")
          ) {
            return "react-vendor";
          }
          if (id.includes("/node_modules/lucide-react/")) {
            return "icons-vendor";
          }
          if (id.includes("/node_modules/matter-js/")) {
            return "matter-vendor";
          }
          if (
            id.includes("/node_modules/react-markdown/") ||
            id.includes("/node_modules/remark-") ||
            id.includes("/node_modules/rehype-") ||
            id.includes("/node_modules/unified/") ||
            id.includes("/node_modules/mdast-") ||
            id.includes("/node_modules/hast-") ||
            id.includes("/node_modules/micromark") ||
            id.includes("/node_modules/unist-") ||
            id.includes("/node_modules/vfile") ||
            id.includes("/node_modules/property-information/") ||
            id.includes("/node_modules/decode-named-character-reference/") ||
            id.includes("/node_modules/character-entities") ||
            id.includes("/node_modules/markdown-table/")
          ) {
            return "markdown-vendor";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5188,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:5189",
      "/webhooks": "http://127.0.0.1:5189",
    },
  },
});
