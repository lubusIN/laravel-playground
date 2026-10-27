# Remote Tooling (Legacy BYO)

> The default free tooling path is now the [Local Companion](./LOCAL_COMPANION.md). This document describes the optional legacy BYO cloud deployment.

This Playground runs Laravel **in the browser** (PHP/WASM). Remote tooling is optional and **BYO only**: the user/team deploys a Tooling Service in their own cloud account to run:

- `composer install`
- `npm/pnpm install`
- `npm run build`
- optionally `npm run dev` (Vite HMR/WebSockets)

The Playground never connects to Google APIs and does not manage any user cloud credentials.

## User Flow

1. User deploys the Tooling Service to their GCP project (Cloud Run).
2. The deploy outputs a URL (e.g. `https://tooling-xyz.a.run.app`) and a shared secret token.
3. In the Playground, the user enters:
   - `TOOLING_URL`
   - `TOOLING_TOKEN`
4. The user can then:
   - run “Build assets” (returns `vendor/` + `public/build/`)
   - start “Dev server” (writes `/workspace/public/hot` to point at the dev URL)

## Quickstart: run the tooling service locally

This is the fastest way to verify the integration before deploying anywhere.

```sh
corepack pnpm -C tools/remote-tooling-service install
cd tools/remote-tooling-service
HOST=127.0.0.1 PORT=8080 TOOLING_TOKEN=lp_dev_token CORS_ORIGINS=http://localhost:5173 corepack pnpm start
```

Then in the Playground:
- Tooling URL: `http://localhost:8080`
- Bearer token: `lp_dev_token`

## Troubleshooting: Composer script failures

If `composer install` fails at `@php artisan package:discover`, it usually means the uploaded zip is missing
`bootstrap/cache` or `storage` directories (empty dirs often get dropped by zip tools), or the project has
install-time assumptions about `.env`.

The tooling service now:
- creates `bootstrap/cache` + `storage/*` if missing
- creates a minimal `.env` (only if you didn’t upload one)
- retries `composer install` with `--no-scripts` if scripts fail (so `vendor/` can still be produced)

You can also force-disable scripts by setting `DISABLE_COMPOSER_SCRIPTS=1` on the tooling service.

## Architecture (split origins)

- Preview HTML is served from `/preview/<scope>/...` via the Service Worker → PHP Worker (WASM).
- Assets are loaded from either:
  - `/preview/<scope>/build/...` (when `public/build` exists), or
  - a remote asset origin via Laravel’s `public/hot` file (dev mode).

## API Contract

The Tooling Service is treated as trusted-by-configuration, but still must enforce strict auth and limits.

### `GET /health`
Returns JSON:
```json
{ "ok": true, "version": "0.1.0" }
```

### Background jobs (recommended)

Use `POST /v1/jobs/build` or `POST /v1/jobs/composer`, stream `/v1/jobs/:id/events`, and download `/v1/jobs/:id/artifact` after success. `DELETE /v1/jobs/:id` cancels an active job. Events use newline-delimited JSON so command output and phase changes arrive while the container is running.

### `POST /build` (legacy synchronous API)
Input:
- Header: `Authorization: Bearer <TOOLING_TOKEN>`
- Body: zip of a project workspace

Output (200):
- `application/zip` response containing build artifacts to merge into `/workspace`:
  - `vendor/` (Composer output)
  - `public/build/` (Vite build output)

Notes:
- The service may ignore all files except the ones needed for a reproducible build.
- Recommended to key internal caching by lockfile hashes.

### Dev mode (optional)
If you support HMR, add endpoints like:
- `POST /dev/start` → returns `{ sessionId, devServerUrl }`
- `POST /dev/fs/write` (sync a file)
- `POST /dev/stop`

Laravel integration: the Playground writes `/workspace/public/hot = devServerUrl`.

## What this solves

- Full dependency freedom (Composer + Node), including native binaries, because they run in a real Linux container.
- Your Playground remains a static site; no central build farm to operate.

## What it doesn’t solve by itself

- Multi-tenant hosted builds (that’s a different product with abuse/quotas/sandboxing).
- Infinite concurrent dev sessions inside a single Tooling Service without session orchestration.
