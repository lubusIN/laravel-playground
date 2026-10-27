<!-- @format -->

# Remote Node/Composer Tooling (BYO) — Plan

This repo’s core promise is **Laravel in the browser** (PHP/WASM + Service Worker preview). Running `composer install` and full Node workflows (`npm install`, `npm run build`, `npm run dev`) is intentionally **not** done in-browser.

Decision: **BYO remote tooling only**.

- Users deploy a “Tooling Service” in their own cloud account (Cloud Run recommended).
- The Playground connects to it via `TOOLING_URL` + `TOOLING_TOKEN`.
- The Tooling Service performs installs/builds and returns artifacts to be applied into `/workspace`.

See:
- `docs/REMOTE_TOOLING.md`
- `docs/REMOTE_TOOLING_SECURITY.md`

## What “BYO” unlocks

- Works with any Composer packages (including private repos) if the user configures auth in *their* Tooling Service.
- Works with any Node packages that run in Linux containers (including native deps) because they’re built remotely.
- Supports “real” `npm run dev` with Vite HMR/WebSockets when configured (remote dev server acts as an **asset origin**).

## Core idea (asset origin split)

- **Laravel HTML is still rendered locally** in the browser (PHP/WASM).
- Frontend assets come from either:
  - production build output in `/workspace/public/build`, or
  - a remote dev server URL (via Laravel’s `public/hot` file).

This matches how Laravel behaves locally: if `public/hot` exists, `@vite(...)` points at the dev server.

## Recommended phases

1. **Build mode (stateless, easiest)**
   - `POST /build` (upload zip → runs composer/npm build → returns zip with `vendor/` + `public/build/`)
2. **Dev mode (HMR)**
   - Start/stop a remote dev session.
   - Write `/workspace/public/hot` with the remote dev server URL.
   - Sync file edits to the remote workspace so HMR can react.

## Appendix: previous design brief (kept for reference)

You are a senior systems architect and full-stack engineer.

I am building a **browser-based Laravel Playground** using **PHP WASM**.
The goal is to create an experience similar to modern online IDEs but optimized for Laravel and general web projects.

IMPORTANT CONTEXT:

- PHP runs fully in the browser via WASM.
- The playground must support MANY frontend stacks (React, Vue, Vite, etc.).
- Users expect a development experience similar to `npm run dev` (watch mode / fast updates).
- Running full Node.js in the browser is NOT the long-term solution.
- The architecture must be scalable and sustainable.

Your job is to DESIGN and IMPLEMENT a production-grade architecture following these rules.

---

## CORE ARCHITECTURE (MANDATORY)

Implement a **Hybrid 2-Tier System**:

### Tier 1 — Browser-Native Dev Runtime (DEFAULT MODE)

Runs entirely in browser:

- Service Worker acts as a virtual dev server
- Module graph management
- File system stored using OPFS (Origin Private File System)
- WASM-based transforms:

  - esbuild-wasm or swc-wasm for JS/TS/JSX
  - lightningcss or equivalent for CSS

- ESM module serving
- HMR-like updates using postMessage or BroadcastChannel
- PHP WASM runtime executes Laravel backend

Tier 1 should provide:

- instant reload
- no Node.js runtime
- no npm install in browser
- fast edit → preview loop

---

### Tier 2 — Remote Node Compatibility Mode (FALLBACK)

Used only when project requires real Node environment.

Examples:

- SSR frameworks
- native node modules
- custom build scripts
- non-browser-compatible tooling

Implementation:

- Docker-based build/dev worker
- runs npm install / npm run dev
- websocket proxy for HMR
- ephemeral containers
- output assets streamed back to browser

System should AUTO-DETECT when Tier 2 is required.

---

## DEPENDENCY STRATEGY (VERY IMPORTANT)

DO NOT run npm install in browser.

Instead:

1. Detect package.json or lockfile changes.
2. Send dependency resolution request to remote builder.
3. Bundle dependencies into ESM chunks.
4. Generate importmap.json.
5. Cache build using hash(lockfile).
6. Browser loads dependencies via import map.

Normal file edits should NEVER trigger dependency rebuilds.

---

## CAPABILITY PROBE SYSTEM

Implement automatic detection:

Use Tier 1 if:

- dependencies are ESM compatible
- no native addons
- no server runtime required

Switch to Tier 2 if:

- node-gyp or native binaries detected
- SSR frameworks detected
- custom node scripts required
- unsupported bundler plugins detected

---

## GOALS

The final system should:

- feel like watch mode / HMR
- support “anything” through fallback
- prioritize instant startup speed
- minimize infrastructure cost
- maximize caching

---

## WHAT NOT TO DO

- Do NOT run full Node.js in browser.
- Do NOT attempt to fully replicate WebContainers.
- Do NOT keep persistent containers per user initially.
- Do NOT depend on npm watch processes in browser.

---

## IMPLEMENTATION PHASES

Phase 1:

- Browser runtime
- module graph
- wasm transforms
- HMR messaging

Phase 2:

- dependency bundling service
- import maps
- cache by lockfile hash

Phase 3:

- remote container fallback
- websocket proxy
- auto tier switching

---

## DELIVERABLES

Provide:

1. High-level system architecture diagram (text-based).
2. Folder structure.
3. Core components list.
4. Browser runtime design.
5. Service Worker dev server implementation plan.
6. Module graph algorithm.
7. HMR messaging flow.
8. Dependency bundling pipeline.
9. Capability probe logic.
10. Remote container orchestration plan.
11. Suggested technologies/libraries.
12. Step-by-step implementation order.

Focus on practical, buildable engineering decisions — not theory.

