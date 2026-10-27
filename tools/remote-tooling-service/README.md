# Laravel Playground Local Companion

Runs Composer and Node builds on the user's computer while Laravel continues to run in the browser through PHP-WASM.

Package scripts execute untrusted code. Companion mode therefore uses a restricted Docker worker by default and refuses direct host execution.

## Start locally

From the repository root:

```sh
corepack pnpm -C tools/remote-tooling-service install
corepack pnpm companion:image
CORS_ORIGINS=http://localhost:5173 corepack pnpm companion
```

The companion prints a random pairing code. In Laravel Playground, open **Workspace → Local Companion**, enter that code, and select **Connect**.

After pairing, open **Workspace → Composer Packages** to inspect the lock file, search Packagist, and add or remove direct dependencies. Every package mutation creates a browser-side rollback snapshot before uploading the project.

The companion listens on `127.0.0.1:8080` by default. It does not listen on the local network.

## Environment variables

- `TOOLING_TOKEN`: optional fixed pairing code; a random code is printed when omitted.
- `CORS_ORIGINS`: required comma-separated list of exact Playground origins.
- `HOST`: listener host; defaults to `127.0.0.1` in companion mode.
- `PORT`: listener port; defaults to `8080`.
- `EXECUTION_BACKEND`: `docker` by default, or `host` for trusted local development.
- `WORKER_IMAGE`: Docker worker image; defaults to `laravel-playground/tooling-worker:0.2.0`.
- `MAX_ZIP_BYTES`: compressed upload limit; defaults to 50 MiB.
- `MAX_ZIP_FILES`: extracted file count limit; defaults to 20,000.
- `MAX_CONCURRENT_JOBS`: defaults to one.
- `TIMEOUT_MS`: timeout for each command; defaults to 15 minutes.
- `JOB_TTL_MS`: successful artifact and completed-job retention; defaults to 30 minutes.
- `SESSION_TTL_MS`: paired browser session lifetime; defaults to eight hours.
- `CACHE_DIR`: dedicated local download storage; defaults to `~/.cache/laravel-playground/downloads-v1`.
- `CACHE_MAX_BYTES`: retained download budget; defaults to 512 MiB. Set to `0` to disable caching.
- `CACHE_TTL_MS`: expire unused cache namespaces; defaults to seven days.
- `DISABLE_COMPOSER_SCRIPTS`: pass `--no-scripts` when set to `1`.
- `DISABLE_NPM_SCRIPTS`: pass `--ignore-scripts` when set to `1`.

Direct host execution requires both `EXECUTION_BACKEND=host` and `ALLOW_UNSAFE_HOST_EXECUTION=1`. It should only be used with projects you trust.

## API

- `POST /v1/pair`: exchange the console pairing code for an origin-bound temporary session token.
- `GET /v1/health`: verify the session and Docker worker image.
- `GET /v1/cache`: inspect retained download usage and the configured budget.
- `DELETE /v1/cache`: remove cached downloads; rejected while jobs are active.
- `GET /v1/composer/search?q=...`: search public packages on Packagist.
- `POST /v1/composer/preflight`: resolve a package without installation or package scripts and compare requirements with the active PHP-WASM platform.
- `POST /v1/jobs/composer`: start a Composer mutation in the background.
- `POST /v1/jobs/build`: start Composer installation and the frontend build in the background.
- `GET /v1/jobs`: list the paired browser session's recent jobs.
- `GET /v1/jobs/:id/events`: stream buffered and live job events as NDJSON.
- `GET /v1/jobs/:id/artifact`: download a successful job's artifact ZIP.
- `DELETE /v1/jobs/:id`: cancel a queued or running job.
- `POST /v1/composer`: run a validated `require` or `remove` action and return updated Composer artifacts.
- `POST /v1/build`: upload a workspace ZIP and receive `vendor/` and `public/build/` as a ZIP.

The last two synchronous endpoints remain for compatibility. The Playground UI uses the background job endpoints so long installs do not leave the user without progress or cancellation controls.

Legacy `/health` remains available for discovery. Legacy remote `/build` authentication is only supported when `COMPANION_MODE=0`.

## Download caching

Composer package archives and npm's content cache are persisted, not `vendor/`, `node_modules/`, build outputs, or authentication configuration. Namespaces are keyed by dependency manifests/lock files, browser origin, execution backend, and worker image. Each install still runs in its temporary project directory.

Unused namespaces expire after seven days. Cleanup checks every minute and after commands finish, evicting least-recently-used namespaces when their retained file bytes exceed the configured budget. Active commands hold cache leases: cleanup waits, and Clear cache is rejected until jobs finish. This is a retained-data budget, not a hard disk quota during an active download. Temporary project files and artifact ZIPs are outside this budget.

Open **Workspace → Local Companion** to refresh usage or select **Clear cache**. Clearing downloads never changes browser workspace files or installed packages. The default local cache survives companion restarts. A cloud/container deployment needs a persistent mount at `CACHE_DIR` to retain it across instance restarts.

Package scripts can modify their writable cache namespace. Origin/manifest partitioning reduces accidental cross-project reuse but is not a security boundary between mutually hostile projects. Use `CACHE_MAX_BYTES=0` for projects where cache reuse is not trusted. This service is not a multi-tenant hosted build sandbox.
