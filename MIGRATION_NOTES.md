# Reelster — Vercel → Cloudflare Workers migration notes

## Initial state (baseline, branch `main`)

- Repo: `/tmp/opencode/vercel-to-workers/reelster` (Rahuletto/reelster, default `main`).
- Stack: SolidStart 1.x + Vinxi 0.4.3 (NOT Next.js; vinext does not apply).
- `package.json` scripts: `dev: vinxi dev`, `build: vinxi build`, `start: vinxi start`.
- `app.config.ts`: `defineConfig({ server: { preset: "vercel" } })`.
- `vite.config.ts`: plain Vite + `vite-plugin-solid`; dev port 3000; esnext target.
- `src/entry-server.tsx`: standard `createHandler` / `StartServer`.
- No `wrangler.toml` / `wrangler.jsonc`, no `.github/workflows`, no `.dev.vars*`.
- Cloudflare account id: d2267056f058af69ac9143bf085cf92a (identifier only; never a secret).
- GitHub Actions currently has NO Cloudflare secrets; Vercel project "reelster" has zero env vars.
- Constraints: additive patches only; no removal of existing scripts/config/files; do not deploy to Cloudflare or touch Vercel; do not merge PR; never print/commit secret values.

## Work log

- [2026-12-07] Baseline inspected via shell (git status clean on `main`, package versions in `package.json` as above). Beginning research on Vinxi/Nitro Cloudflare preset and wrangler config before changing files.

## Research findings (sources)

- SolidStart v1 config reference: https://docs.solidjs.com/solid-start/v1/reference/config/define-config — for Cloudflare set:
  `server: { preset: "cloudflare_module", rollupConfig: { external: ["__STATIC_CONTENT_MANIFEST", "node:async_hooks"] } }`
  and in wrangler config `compatibility_flags = ["nodejs_compat"]` (needed because SolidStart uses async local storage).
- Nitro Cloudflare provider docs: https://nitro.build/deploy/providers/cloudflare — `cloudflare_module` is the current preset for Workers (the old `cloudflare` preset is service-worker style); static assets served via Nitro / Workers assets; `cloudflare_durable` is deprecated and builds the same output as `cloudflare_module`.
- Vinxi CLI docs (Context7 `/nksaraf/vinxi`, deployment guide): `vinxi build --preset <preset>` or `SERVER_PRESET=<preset>` selects a Nitro preset; supported presets include `cloudflare-module`, `cloudflare`, `cloudflare-pages`. Config `server.preset` in SolidStart v1 is the durable place to set it.
- Cloudflare static assets binding: https://developers.cloudflare.com/workers/static-assets/binding/ — `assets.directory`, `assets.binding` (`ASSETS`), and `run_worker_first` (default false = assets first; set true to route SSR requests through the Worker). `.assetsignore` can exclude server files from the asset directory.
- SolidStart v2 uses a completely different config (`vite.config.ts` + `solidStart()` + `@cloudflare/vite-plugin`); this repo is v1, so do NOT port that pattern.
- TinyFish search/fetch verified for grounding; no secret values were queried or logged.

## Tooling

- bun 1.4.5, node v26.13.1, npm 11.20.0, gh authenticated as Rahuletto. No `node_modules` initially; `bun install` next to pin actual versions and inspect build output.

## DIRECTIVE CHANGE (user, same session): plain Vite target, not Vinxi/SolidStart

User explicitly superseded the Vinxi/SolidStart Cloudflare-preset target with a **plain Vite** target: Vite is build tool/dev server, keep Solid UI components via `vite-plugin-solid`, drop the SolidStart/Vinxi meta-framework (file routing, server functions, SSR harness) as the target. Additive only; do not delete SolidStart/Vinxi files, mark them legacy.

**Status of earlier Vinxi work:** research only. No config/source/deploy files were changed before the directive; the only repo mutation was `bun install` (lockfile refresh + node_modules). Therefore there are no Vinxi-preset patches to supersede/revert; the research above is retained as background evidence only.

### Inventory — what reelster actually uses (file:line evidence)

SolidStart/Vinxi coupling (legacy, to be replaced by the new Vite entry, not deleted):
- `src/app.tsx:1-2` — `Router` from `@solidjs/router`, `FileRoutes` from `@solidjs/start/router` (SolidStart file routing).
- `src/app.tsx:4` — `import "./app.css"`.
- `src/entry-client.tsx:2,4` — `mount, StartClient` from `@solidjs/start/client`; mounts into `#app`.
- `src/entry-server.tsx:2` — `createHandler, StartServer` from `@solidjs/start/server` (SSR harness).
- `src/global.d.ts:1` — triple-slash reference to `@solidjs/start/env`.
- `app.config.ts:1,4` — `defineConfig` from `@solidjs/start/config`, `server.preset: "vercel"`.
- `package.json:8-10` — dev/build/start are `vinxi dev|build|start`; `vinxi` dependency at line 14.

Server-side work that exists:
- `src/routes/api/reels.ts:1` — `APIEvent` from `@solidjs/start/server`.
- `src/routes/api/reels.ts:13` — exported `POST({ request }: APIEvent)` handler.
- `src/routes/api/reels.ts:14,16` — reads JSON body `url`, validates `instagram.com`.
- `src/routes/api/reels.ts:26` — `instagramGetUrl(url)` → `utils/instaql.ts:62-75` performs a server-side `fetch` POST to `https://www.instagram.com/graphql/query` with a `doc_id`.
- `src/routes/api/reels.ts:6,37,38,39` — fetches remote media URL, converts Blob→ArrayBuffer→`Buffer.from(...).toString("base64")` (needs Node-compatible `Buffer`, e.g. `nodejs_compat` on Workers).
- `src/routes/api/reels.ts:53-57,60-65` — JSON `Response` success/error.
- `src/routes/index.tsx:73-103` — client calls `fetch("/api/reels", { method: "POST", ... })`, decodes base64 via `atob`/`URL.createObjectURL` (`:42-59,92-95`).
- No server functions found: no `use server`, `server$`, `query(`, `createAsync` occurrences anywhere in `src/`.
- No Supabase/D1/KV/database bindings or auth callbacks found; no external service other than the Instagram GraphQL fetch.

Client-only UI:
- `src/routes/index.tsx:1` — `createSignal, onCleanup` from `solid-js` (no SSR-only imports).
- `src/routes/[...404].tsx:1` — `A` from `@solidjs/router`.
- `src/app.css`, `src/routes/index.tsx:105-215`, `src/routes/[...404].tsx:5-45` — plain DOM/Solid markup.

### Decision: BACKEND NEEDED — plain Vite SPA + a Worker API backend (Nitro worker)

Evidence: `src/routes/api/reels.ts:6,26,37-39` performs a server-side Instagram GraphQL request and media fetch, and returns base64 bytes to the browser (`src/routes/index.tsx:73-95`). That work cannot run in a static-only deployment, so "no backend needed" is **rejected**. There are no server functions or SSR data-fetching to preserve, so only the `/api/reels` POST handler must move to a backend Worker; the rest of the UI is a client-rendered SPA.

Chosen shape (additive): Vite builds the Solid SPA to `dist/client`; Nitro (`cloudflare_module` preset) builds a Worker from a new `server/api/reels.post.ts` handler that reuses the existing `utils/instaql.ts`; `wrangler.jsonc` serves `.output/public` as static assets and routes `/api/*` to the Worker. If Nitro's installed 2.9.7 Cloudflare output proves bundler-incompatible with Wrangler, the documented fallback is a hand-written Worker entry (same decision, different backend builder).

## VERIFICATION — Workers typecheck gate (2026-12-07)

### Baseline (before fix)
- Command: `bun run typecheck:workers` → `$ tsc -p tsconfig.workers.json --noEmit`
- Exit code: **2**; 41 diagnostics, **all** inside `node_modules` declaration files:
  - `h3/dist/index.d.ts:29` TS2552 `FetchEvent`
  - `nitropack/...nitro.18796496.d.mts:20-21` TS2307 `firebase-functions/v2/https`, `firebase-functions`; `:45` TS2321; `:65` TS2344 ×2
  - `lru-cache/dist/esm/index.d.ts:973,985,997,1009,1032` TS2416 iterator/forEach vs `Map<K,V>`
  - `unimport/dist/index.d.ts:8` TS1046; `jiti/dist/jiti.d.ts:3` TS2440
  - `unplugin/dist/index.d.mts:1-20` TS2307 optional bundler drivers (`@farmfe/core`, `@rspack/core`, `webpack`, `rolldown`)
  - `unstorage/dist/index.d.ts:1-16` TS2307 optional drivers, `:276,279,343,347` TS2304 `R2Bucket`/`KVNamespace`
  - `webpack-virtual-modules/lib/index.d.ts:1` TS2307 `webpack`
  - `@types/node/process.d.ts:565` TS2430 vs `NitroStaticBuildFlags`
- Zero diagnostics in own sources (`src/workers-entry.tsx`, `src/routes/*`, `server/**`, `utils/**`, `types/**`, `vite.workers.config.ts`, `nitro.config.ts`).
- Status: resolved by the additive fix below.

### Fix applied (smallest additive config change)
- File changed: `tsconfig.workers.json` — added `"skipLibCheck": true` inside `compilerOptions` (one line, additive).
- Rationale: every baseline diagnostic originated in third-party `.d.ts`/`.d.mts` files (optional/uninstalled driver typings, mismatched iterator definitions, missing Workers globals in library declarations). `skipLibCheck` suppresses checking of declaration files while our own sources remain fully checked under `strict: true`. No dependency downgrade/removal, no `node_modules` edits, no pre-existing SolidStart/Vinxi source edits. No `lib`/`types` adjustment was strictly necessary: our sources do not reference `FetchEvent`, `R2Bucket`, `KVNamespace`, or any optional driver type.
- Second file changed: `MIGRATION_NOTES.md` (this VERIFICATION section). No other source/config files changed.

### Final gate results
1. `bun run typecheck:workers`
   - Actual command: `tsc -p tsconfig.workers.json --noEmit`
   - Exit code: **0**
   - Output: only the `$ tsc ...` echo line; zero diagnostics.
2. `bun run build:workers`
   - Actual command: `vite build --config vite.workers.config.ts && nitro build`
   - Exit code: **0**
   - Key output: `✓ 27 modules transformed`; `dist/client/index.html`, `dist/client/assets/index-DzsWIy1C.css` (7.80 kB), `dist/client/assets/index-Ba0aocH6.js` (40.21 kB); `✔ Generated public .output/public`; `ℹ Building Nitro Server (preset: cloudflare_module)`; `✔ Nitro Server built` — `.output/server/chunks/routes/api/reels.post.mjs`, `.output/server/chunks/runtime.mjs`, `.output/server/index.mjs`; total 156 kB (50 kB gzip). Non-fatal advisory only: `Browserslist: caniuse-lite is outdated`.
   - No deploy, no Vercel access, no commit/push.
- Result: both Workers gates green. No genuine bug found in own sources (zero diagnostics there before and after the fix).

### Wrangler bundle validation (local dry-run, no deploy)

- Command: `bunx wrangler deploy --dry-run --outdir /tmp/opencode/vercel-to-workers/reelster-dryrun`
- Exit code: **0**. Wrangler 4.171.0 read 5 files from `.output/public`, reported `Total Upload: 187.23 KiB / gzip: 49.32 KiB`, binding `env.ASSETS`, and `--dry-run: exiting now.` — no account/token used, no Cloudflare API contact.
- The Nitro `cloudflare_module` entry's bare `import "__STATIC_CONTENT_MANIFEST"` (`.output/server/index.mjs`) bundled cleanly; the documented hand-written-Worker fallback is **not needed**.
- `/api/reels` handler is present in `.output/server/chunks/routes/api/reels.post.mjs`; SPA assets (`index.html`, hashed CSS/JS, favicon) are in `.output/public`.
- `.gitignore` extended additively with `.nitro` so local Nitro typegen output is not committed.
- Deployment is intentionally NOT performed here: CI is the deploy path, and it remains blocked until repo owners add `CLOUDFLARE_API_TOKEN` (secret) and `CLOUDFLARE_ACCOUNT_ID` (variable or secret). No credential values are stored in this repo or these notes.

### Legacy files intentionally kept (additive migration)

- `app.config.ts`, `src/app.tsx`, `src/entry-client.tsx`, `src/entry-server.tsx`, `src/global.d.ts`, `src/routes/**` remain untouched and are **legacy** under the new plain-Vite Workers build. The new client entry is `src/workers-entry.tsx` (explicit `Router`/`Route`), and the new backend handler is `server/api/reels.post.ts`.
- Original `dev`, `build`, `start` scripts (Vinxi) are preserved verbatim; new parallel scripts are `dev:workers`, `build:workers`, `preview:workers`, `deploy:workers`, `typecheck:workers`.

## Pull request

- Branch: `feat/cloudflare-workers` (commit `e5074d1` + docs-only PR-URL follow-up).
- PR: https://github.com/Rahuletto/reelster/pull/1 — base `main`, open, **not merged**.
- No Cloudflare deploy and no Vercel changes were made locally; CI deploy remains pending manual credential setup.

## Runtime blocker fix (Workers actually starts)

Verdict: the previously blocked Worker now starts under `wrangler dev --local` and serves the SPA, SPA fallback, and the real `/api/reels` backend with structured JSON errors; no Cloudflare deploy was performed.

### Root cause found
- Review evidence: `nitropack` 2.9.7's `cloudflare_module` entry imported `__STATIC_CONTENT_MANIFEST`, a module Wrangler only synthesizes for legacy Workers Sites, never for the modern `assets` binding. Startup died with `Module not found: file:///bundle/__STATIC_CONTENT_MANIFEST`.
- Confirmed locally before patching: `node_modules/nitropack/dist/nitro.mjs:3135` declared the external and `node_modules/nitropack/dist/runtime/entries/cloudflare-module.mjs:7` imported it.
- A second cause appeared after upgrading alone: in Nitro 2.14.0 the preset name `cloudflare_module` kebab-cases to `cloudflare-module`, which also matches the legacy preset alias. Without a Nitro `compatibilityDate`, resolver sorting picks `cloudflare-module-legacy` (no minimum date) over the modern preset (requires >= 2024-09-19). Build then failed with `Cannot resolve "__STATIC_CONTENT_MANIFEST" ... externals are not allowed!`.

### Additive changes
- `package.json`: pinned `nitropack` from `2.9.7` to `2.14.0` (current stable). `bun.lockb` regenerated. All original `dev`/`build`/`start` scripts and legacy SolidStart/Vinxi sources unchanged.
- `nitro.config.ts`: added `compatibilityDate: "2026-12-07"` (matches `wrangler.jsonc`) so the modern `cloudflare-module` preset is selected; removed only the stale `__STATIC_CONTENT_MANIFEST` entry from `rollupConfig.external` and documented why. `node:async_hooks` remains external, and `publicAssets`/`srcDir` are unchanged.
- `.gitignore`: added `.wrangler` (local Wrangler state only).
- `.github/workflows/ci-workers.yml` (new): `pull_request` (main) + `workflow_dispatch` gate running typecheck, build, wrangler dry-run, and a `wrangler dev --local` smoke with HTTP assertions. No secrets. The existing main-only `deploy-workers.yml` is untouched.

### Verification (all local, no deploy, no Vercel, no secrets printed)
- Docs consulted first: Nitro Cloudflare provider guide (`nitro.build/deploy/providers/cloudflare`, preset `cloudflare_module`, zero-config Workers build, `env.ASSETS`) and Cloudflare Workers static-assets binding guide (`run_worker_first` route array, `binding: ASSETS`, `not_found_handling: "single-page-application"`). Confirmed `__STATIC_CONTENT_MANIFEST` belongs only to Nitro's separate legacy preset; the modern `assets` binding does not synthesize it.
- `BUN_INSTALL_CACHE_DIR=/mnt/buoy/marban/.cache/notelm/bun-cache bun install` -> exit 0; `+ nitropack@2.14.0`, 234 packages, lockfile saved. (Cache-dir env from the known tmpfs-quota workaround; no symlink needed.)
- `bun run typecheck:workers` -> exit 0 (before and after the fix).
- `bun run build:workers` -> first attempt after version bump alone: exit 1 (legacy preset selected, manifest unresolvable); after adding `compatibilityDate`: exit 0, log `Building Nitro Server (preset: cloudflare-module, compatibility date: 2026-12-07)`, no `__STATIC_CONTENT_MANIFEST` in `.output/` or `dist/`.
- `wrangler deploy --dry-run --outdir /tmp/opencode/reelster-fix-dryrun` -> exit 0; 6 files from `.output/public`, `env.ASSETS` binding, `--dry-run: exiting now.`
- `wrangler dev --local --port 8793 --persist-to /tmp/opencode/reelster-fix-wrangler-state` -> started cleanly (`Ready on http://localhost:8793`), no manifest error.
- `GET /` -> 200 with SPA HTML (`<div id="root">`); `GET /some/deep/route` -> 200 SPA fallback; `POST /api/reels` with `{}` and with a non-Instagram URL -> 400 `{"error":"Invalid Instagram URL"}`; `GET /api/reels` and `PUT /api/reels` -> 405 JSON method error. Worker stayed alive throughout.
- The exact bash body of the new CI smoke step was extracted from the workflow and run locally -> exit 0 with the same four statuses.

### Remaining blockers
- None found for the Workers runtime path. Merge-time credential setup for the separate main-only deploy workflow is still a manual repo-owner task; the PR gate needs no secrets.
