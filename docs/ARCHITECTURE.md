# Architecture

The playground runs entirely in the browser:

- A **Service Worker** intercepts requests under `/preview/<scope>/*` (and same-origin subresource requests whose referrer is a preview URL).
- A **PHP (WASM) runtime** lives inside a **Web Worker** and serves requests via `php.request()`.
- The Laravel project filesystem lives at `/workspace` (Emscripten FS) and is persisted via a **zip snapshot in IndexedDB** (overlay-style).
- The UI talks directly to the PHP worker (and the SW forwards preview requests to it).

## Preview flow
1. UI boots a PHP Web Worker and registers the Service Worker.
2. Worker generates a unique `<scope>` and the UI shows an `<iframe src="/preview/<scope>/">`.
3. The Service Worker forwards preview requests to the UI tab (message bridge), which forwards them to the PHP worker.
4. The PHP worker executes `public/index.php` (and serves real files from `public/` when present).

## Persistence
The PHP build used for MVP does not ship Emscripten IDBFS, so the playground persists an overlay snapshot:
- On boot: restore a zip snapshot from IndexedDB into `/workspace` (selected writable paths).
- On changes (file writes, artisan runs, web requests): re-zip those paths and store back to IndexedDB (debounced).
