// Nitro builds only the backend Worker for Cloudflare Workers.
// The frontend is a plain Vite SPA built into dist/client by vite.workers.config.ts.
import { defineNitroConfig } from "nitropack/config";

export default defineNitroConfig({
  preset: "cloudflare_module",
  // Nitro scans api/** and routes/** relative to srcDir. The legacy SolidStart
  // src/routes/** tree is deliberately outside this directory.
  srcDir: "server",
  publicAssets: [{ dir: "../dist/client", baseURL: "/" }],
  rollupConfig: {
    external: ["__STATIC_CONTENT_MANIFEST", "node:async_hooks"],
  },
});
