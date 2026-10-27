# Local Companion

The Local Companion is the free tooling path for Laravel Playground. PHP and Laravel continue to execute in the browser through WebAssembly. Composer, npm, native dependencies, and frontend builds run in an isolated local Docker worker.

## Architecture

```text
Browser workspace
  -> origin-bound companion session
  -> temporary project directory
  -> restricted Docker worker
  -> artifact ZIP
  -> browser workspace import
```

The browser remains the workspace source of truth. The companion does not receive arbitrary host paths. Failed and cancelled job directories are removed immediately; successful artifact ZIPs expire after 30 minutes by default.

## Development setup

Docker Desktop or Podman with Docker-compatible CLI support must be running before building the worker image.

```sh
corepack pnpm -C tools/remote-tooling-service install
corepack pnpm companion:image
CORS_ORIGINS=http://localhost:5173 corepack pnpm companion
```

If Vite selects another port, include it explicitly, for example:

```sh
CORS_ORIGINS=http://localhost:5173,http://localhost:5174 corepack pnpm companion
```

Open **Workspace → Local Companion**, use `http://127.0.0.1:8080`, and enter the pairing code printed in the terminal. Pairing creates a temporary token bound to the current browser origin. Neither the pairing code nor session token is saved to LocalStorage.

## Composer package manager

After connecting, open **Workspace → Composer Packages**. The Installed tab reads `composer.json` and `composer.lock` from the browser workspace. The Add package tab searches Packagist through the companion and supports optional version constraints and development dependencies.

Selecting **Check** performs a no-install, no-script, no-plugin dependency resolution in a temporary workspace. The result shows the selected version, declared PHP extension requirements, missing PHP-WASM extensions, Composer output, and an explicit confirmation before installation. The installation endpoint repeats the extension guard before returning artifacts.

Package installation also requires the companion worker PHP version to exactly match the active PHP-WASM version. The provided worker image is pinned for this reason; unsafe host execution may preflight dependencies but is rejected for installation when its PHP version differs.

Add and remove actions send a ZIP without `vendor/` to the companion, execute Composer inside the restricted worker, and merge only `vendor/`, `composer.json`, and `composer.lock` back into the browser. A lightweight named snapshot is created before every mutation so the previous workspace can be restored from **Workspace → Snapshots** without duplicating the entire vendor tree.

Composer mutations and full asset builds run as background jobs. Their modal shows the current phase, elapsed time, live stdout/stderr, and a cancel action. The companion keeps a short, token-scoped job history and replays buffered events if the browser reconnects to the stream.

## Download cache

Repeated installs reuse download data while always installing packages in a fresh temporary workspace. The companion retains Composer's [package archive cache](https://getcomposer.org/doc/06-config.md#cache-files-dir) and npm's [content-addressable cache](https://docs.npmjs.com/cli/v11/commands/npm-cache/). Installed dependency directories and authentication configuration are not cached.

The default retained-data budget is 512 MiB, with least-recently-used eviction and seven-day inactivity expiry. Cleanup runs after commands and every minute without removing active caches. Downloads may temporarily exceed this budget while running; project files and artifact ZIPs have separate lifecycles.

Use **Workspace → Local Companion → Clear cache** to remove downloads without changing installed packages or workspace files. Configure `CACHE_DIR`, `CACHE_MAX_BYTES`, and `CACHE_TTL_MS` on the companion; set `CACHE_MAX_BYTES=0` to disable reuse. Cache namespaces are scoped by browser origin, dependency files, backend, and worker image, but writable caches are not a security boundary against malicious package scripts.

## Isolation defaults

The Docker worker has:

- a read-only root filesystem;
- a writable temporary workspace plus a scoped package download cache mount;
- all Linux capabilities removed;
- `no-new-privileges` enabled;
- CPU, memory, and process limits;
- a temporary `/tmp` filesystem;
- automatic removal after every command.

Registry networking remains enabled because Composer and npm require downloads. Private registry credentials are not supported yet.

## Current scope

The first version supports one-shot `composer install`, `composer require`, `composer remove`, `npm install`, and `npm run build`. Persistent development sessions, Vite HMR, interactive terminal forwarding, incremental synchronization, and private registry credentials are future phases.

Compatibility checks cover declared Composer requirements. A package can still depend on undeclared native behavior, unsupported networking, processes, or filesystem semantics, so a successful preflight cannot guarantee runtime compatibility.
