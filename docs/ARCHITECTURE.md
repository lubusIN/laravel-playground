# Architecture

**Playground for Laravel** runs Laravel applications entirely in the browser:

- **Service Worker (`src/sw.ts`)**: Intercepts requests under `/preview/<scope>/*` (and same-origin subresource requests from preview frames), enforces outbound networking policies, and forwards preview requests to the active tab.
- **PHP WebAssembly Worker (`src/php/worker-thread.ts`)**: Runs PHP 8.3 or 8.4 (`@php-wasm/web`) inside a dedicated Web Worker, serving HTTP requests via `public/index.php`, running Artisan/Composer commands, and executing SQLite queries.
- **Persistence & Checkpoints (`src/php/checkpointStore.ts`)**: The `/workspace` filesystem (source, SQLite database, generated assets, and `vendor/`) is persisted in IndexedDB as scoped project snapshots, vendor dependency archives, and immutable demo baselines (used by **Reset demo / Reset project**).
- **Frontend Asset Builds (`src/node/`)**: Executes Vite/npm builds in-browser via `@vivari/core` and persists built `public/build` artifacts to the workspace checkpoint.

## Preview Flow

1. The UI initializes the PHP Web Worker and waits for the Service Worker controller.
2. Each workspace tab generates a unique `<scope>` and renders the preview iframe at `/preview/<scope>/`.
3. The Service Worker bridges preview HTTP requests to the tab, which dispatches them to the PHP worker and returns the rendered response.

## Deployment & Delivery Modes

- **Standard Mode**: Multi-project environment supporting new projects, snapshots, ZIP import/export, Local Folder Sync, and launching public GitHub repositories.
- **Dedicated Mode**: Locks the deployment to a configured repository and supports **application release-based prepared workspace delivery**. GitHub Actions attaches `workspace.zip`, `workspace.json`, `playground-releases.json`, and Sigstore provenance attestations to normal application releases; Cloudflare Pages Functions (`/functions/__prebuilt_release__/`) verify and stream those assets directly without runtime GitHub REST API calls or personal access tokens.
