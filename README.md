# Laravel Playground (PHP→WASM)

Browser-only Laravel runtime inspired by WordPress Playground.

## Prereqs
- Node 20+
- `pnpm` via Corepack (no global install needed). You do **not** need `corepack enable` (it may require `sudo` on macOS).

## Install
```sh
corepack pnpm install
```

## Build a real Laravel 12 rootfs
This project expects a `rootfs.zip` at `apps/playground/public/rootfs.zip`.

```sh
corepack pnpm base-image
```

That command uses your local `php` + `composer` to create a pinned Laravel project, install `vendor/`, and zip it.

If the preview shows `Composer detected issues in your platform` (e.g. requiring PHP 8.4 while the playground runs PHP 8.3), rebuild the base image:

```sh
corepack pnpm base-image -- --clean
```

## Run
```sh
corepack pnpm dev
```

Open the URL printed by Vite.

### Trusted application previews on localhost

For applications you trust, such as a reviewed Gymie import, add this line to
`apps/playground/.env.development.local`:

```dotenv
VITE_PLAYGROUND_TRUSTED_LOCAL_PREVIEW=true
```

Run `corepack pnpm dev` and open `http://localhost:5173/`. If Vite is already running,
reload the page after the server picks up the setting. Saved projects and assets
remain available.

This opt-in lets preview scripts use the local Playground shell's browser
storage and APIs. Standard hosted previews retain the opaque sandbox.

## Notes
- If `rootfs.zip` is missing, the playground boots a tiny stub filesystem to validate the SW/worker plumbing (not real Laravel).
- The preview runs under a per-tab scoped path (e.g. `/preview/<scope>/`) so multiple tabs can run independently.
- Optional tool: if your base image includes Adminer, open it at `/preview/<scope>/__tools__/adminer.php` and connect to SQLite at `/workspace/database/database.sqlite`.

## Local Companion (optional)
Composer and Node cannot run universally inside the browser. The free tooling path uses a localhost companion with a restricted Docker worker for `composer install`, `npm install`, and `npm run build`.

Docs:
- `docs/LOCAL_COMPANION.md`

Optional legacy BYO cloud tooling:
- `docs/REMOTE_TOOLING.md`
- `docs/REMOTE_TOOLING_SECURITY.md`

## Experimental browser build
The Workspace menu includes **Browser Build** in development. It sends only frontend build sources to the separate browser-Linux runtime and imports the verified `public/build` output back into Laravel. This is an opt-in experiment, not an npm/Composer replacement: dependencies must already be bundled in the runtime image, and the build can take several minutes and reserve over 2 GiB of WASM memory.

Prepare the runtime image as described in `tools/browser-runtime-spike/README.md`, then run `corepack pnpm browser-runtime` alongside `corepack pnpm dev`. Open **Workspace → Browser Build**, wait for “Runtime ready,” then click **Build assets**. For a deployed static app, set `VITE_BROWSER_RUNTIME_URL` at build time, serve the runtime assets separately, and configure the app host with COOP/COEP and a `cross-origin-isolated` Permissions-Policy allowing the runtime origin. This path is not validated for production or every browser.

If Browser Build reports that the page is not cross-origin isolated, restart the dev server and hard reload the Playground tab. In DevTools, `window.crossOriginIsolated` must be `true`. For a static host, the Playground HTML response needs `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, and `Permissions-Policy: cross-origin-isolated=(self "https://your-runtime-origin.example")`. The separate runtime must also allow cross-origin embedding (the included runtime server does this). Serve both over HTTPS in production; JavaScript cannot add these document headers after the page has loaded.

## License

Playground is licensed under the [MIT License](LICENSE). Bundled third-party assets retain their [license notices](apps/playground/public/THIRD-PARTY-NOTICES.txt).
