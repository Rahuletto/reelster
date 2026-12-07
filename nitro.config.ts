// Nitro builds only the backend Worker for Cloudflare Workers.
// The frontend is a plain Vite SPA built into dist/client by vite.workers.config.ts.
import { defineNitroConfig } from "nitropack/config";

export default defineNitroConfig({
  preset: "cloudflare_module",
  // Required so preset resolution selects the modern cloudflare-module preset
  // (needs >= 2024-09-19) instead of its cloudflare-module-legacy alias, which
  // still imports __STATIC_CONTENT_MANIFEST. Matches wrangler.jsonc.
  compatibilityDate: "2026-12-07",
  // Nitro scans api/** and routes/** relative to srcDir. The legacy SolidStart
  // src/routes/** tree is deliberately outside this directory.
  srcDir: "server",
  publicAssets: [{ dir: "../dist/client", baseURL: "/" }],
  // Nitro >= 2.14 serves public assets through the Workers `ASSETS` binding in
  // the cloudflare_module entry; the old __STATIC_CONTENT_MANIFEST import now
  // lives only in the separate cloudflare-module-legacy preset and must not be
  // referenced (the modern assets binding never synthesizes that module).
  rollupConfig: {
    external: ["node:async_hooks"],
  },
});
