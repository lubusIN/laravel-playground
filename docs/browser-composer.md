# Browser-Based Composer Package Installation for Laravel Playground

## Architecture Overview

Laravel Playground executes Laravel 12 and PHP 8.3 entirely inside the client's web browser using `@php-wasm/web-8-3` (Asyncify / JSPI WebAssembly). All dependency management, package resolution, extraction, and autoloading run on the user's machine without server-side PHP execution, Docker containers, or paid cloud builders.

```
┌────────────────────────────────────────────────────────────────────────┐
│                          User Browser Window                           │
│                                                                        │
│   ┌───────────────────────────┐      ┌───────────────────────────────┐ │
│   │   Monaco Code Editor      │      │     ComposerPackagesModal     │ │
│   │   & Laravel Preview       │      │  (Packagist Search & Manager) │ │
│   └─────────────┬─────────────┘      └──────────────┬────────────────┘ │
│                 │                                   │                  │
│                 ▼                                   ▼                  │
│       Client API (`client.ts`) ─── Worker Bridge ───┐                  │
│                                                     │                  │
│   ┌─────────────────────────────────────────────────┴────────────────┐ │
│   │                     Web Worker Thread                            │ │
│   │                                                                  │ │
│   │   ┌──────────────────────────────────────────────────────────┐   │ │
│   │   │                    PHP-WASM Runtime                      │   │ │
│   │   │                                                          │   │ │
│   │   │   • Official Composer 2.10.3 (`/composer/bin/composer`)  │   │ │
│   │   │   • Virtual Filesystem MEMFS (`/workspace`)             │   │ │
│   │   │   • Laravel 12 Kernel & Artisan CLI                      │   │ │
│   │   │                                                          │   │ │
│   │   │   [RemoteFilesystem / HttpDownloader]                    │   │ │
│   │   │                     │                                    │   │ │
│   │   │        `post_message_to_js()` (Fiber pause)              │   │ │
│   │   │                     ▼                                    │   │ │
│   │   │   [JS Worker HTTP Bridge Handler]                        │   │ │
│   │   │                     │                                    │   │ │
│   │   │                     ▼                                    │   │ │
│   │   │         Browser `fetch()` API                            │   │ │
│   │   └─────────────────────┬────────────────────────────────────┘   │ │
│   │                         │                                        │ │
│   └─────────────────────────┼────────────────────────────────────────┘ │
└─────────────────────────────┼──────────────────────────────────────────┘
                              │ HTTPS (CORS Proxy for non-CORS hosts)
                              ▼
┌────────────────────────────────────────────────────────────────────────┐
│       Restricted Edge CORS Proxy (Cloudflare Worker / Dev Proxy)       │
│                                                                        │
│   • Domain allowlist: packagist.org, repo.packagist.org, github.com    │
│   • Anti-SSRF protection: blocks private IPs, loopback, internal hosts │
│   • Edge caching: packages.json, p2/*.json, and distribution zips      │
└─────────────────────────────┬──────────────────────────────────────────┘
                              │
                              ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        Upstream Package Sources                        │
│                                                                        │
│   • Packagist v2 Metadata (`repo.packagist.org`)                       │
│   • GitHub Distribution Archives (`api.github.com`, `codeload`)        │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 1. Official Composer Execution in WebAssembly

### Executable Packaging
Instead of a simplified custom dependency solver in JavaScript, the playground runs the official **Composer 2.10.3** dependency resolver in PHP-WASM.
The runtime assets are packaged in `apps/playground/public/composer.zip` (1.2 MB compressed). Upon first invocation of any Composer command, the worker unzips the archive into `/composer` in MEMFS.

### SAPI & CLI Compatibility
In `@php-wasm`, PHP executes within the `cli` or `embed` SAPI. Composer requires CLI arguments passed via `$_SERVER['argv']` and `$_SERVER['argc']`. When `runComposer(args)` is called:
```php
$argv = json_decode($argvJson, true);
$_SERVER['argv'] = $argv;
$_SERVER['argc'] = count($argv);
$_SERVER['COMPOSER_HOME'] = '/workspace/.composer';
putenv('COMPOSER_HOME=/workspace/.composer');
putenv('COMPOSER_CACHE_DIR=/workspace/.composer/cache');
putenv('COMPOSER_DISABLE_XDEBUG_WARN=1');
putenv('COMPOSER_ALLOW_SUPERUSER=1');

require '/composer/bin/composer';
```

### Process Isolation & Subprocesses
WASM environments cannot fork or spawn native POSIX processes. Standard Composer tools or Symfony Console commands invoke `proc_open()` or `popen()` for terminal detection (`stty size`, `tput cols`, etc.).
We attach the isomorphic `@php-wasm/universal` `sandboxedSpawnHandlerFactory` to the runtime:
```ts
await php.setSpawnHandler(
  sandboxedSpawnHandlerFactory({
    stdout: () => {},
    stderr: () => {},
    onExit: () => {}
  })
);
```
Additionally, Composer's internal `Process.php` was patched so that calls returning `false` terminate safely with exit code 0 rather than crashing PHP-WASM.

---

## 2. Browser Networking Adapter

### Fiber Pause & Resume via `post_message_to_js`
WebAssembly cannot directly perform arbitrary TCP socket operations without browser APIs. However, `@php-wasm/universal` provides bidirectional asynchronous messaging via `post_message_to_js($payload)`:
1. In `src/Composer/Util/RemoteFilesystem.php`, outgoing HTTP and HTTPS requests are intercepted:
   ```php
   $req = json_encode(['action' => 'http_download', 'url' => $url, 'method' => $method, 'headers' => $headers]);
   $resJson = post_message_to_js($req);
   ```
2. In `worker-thread.ts`, `php.onMessage(async (msg) => { ... })` receives the message, invokes browser `fetch()`, and resolves with the response headers and base64/text body.
3. Because the WASM build utilizes Asyncify/JSPI, calling `post_message_to_js` pauses the PHP fiber execution, yields control to the JavaScript event loop, and resumes execution seamlessly when the promise resolves.

### Restricted Edge CORS Proxy
Packagist API endpoints (`repo.packagist.org`) and GitHub distribution zipballs (`codeload.github.com`) do not emit permissive CORS headers for arbitrary browser origins.
The browser routes these requests through a restricted CORS proxy:
- **Local Dev Server**: Vite middleware plugin (`restrictedComposerProxyPlugin` in `apps/playground/vite.config.ts`).
- **Production Edge**: Cloudflare Worker (`tools/cors-proxy/worker.js`).

**Security Enforcement in the Proxy:**
- Strict host allowlist (`packagist.org`, `repo.packagist.org`, `api.github.com`, `codeload.github.com`, `github.com`, `raw.githubusercontent.com`, `objects.githubusercontent.com`, `gitlab.com`, `bitbucket.org`).
- Anti-SSRF filters: blocks private IP ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.1, localhost, link-local 169.254.0.0/16, IPv6 loopback).
- HTTP methods limited to `GET`, `HEAD`, and `OPTIONS`.
- Sensitive authentication headers stripped.
- Edge caching enabled for metadata (`.json`) and distribution archives (`.zip`), reducing latency and bandwidth.

---

## 3. Package Installation Workflow

When a user installs a package from the UI or via CLI:
```bash
composer require vendor/package --prefer-dist --no-plugins --no-scripts --no-interaction --update-no-dev
```

The execution flow:
1. **Preflight Compatibility Check**: The UI queries `repo.packagist.org/p2/{package}.json` and compares required PHP versions and `ext-*` requirements against `api.getPhpPlatform()`. Unsupported extensions (e.g. `ext-gd`, `ext-redis`) trigger an informative warning.
2. **Snapshot Creation**: An automatic safety snapshot is stored before running Composer, enabling instant rollback if an error occurs.
3. **Dependency Resolution**: Official Composer solver runs in-WASM, resolving transitive dependencies, conflicts, and version constraints.
4. **Archive Download & Extraction**: Composer downloads package zipballs via the network bridge and extracts files into `/workspace/vendor/{vendor}/{package}` using PHP's built-in `ZipArchive` extension.
5. **Autoloader Generation**: Composer writes `/workspace/vendor/autoload.php` and `/workspace/vendor/composer/autoload_*.php`.
6. **Autoloader Sanitization**: `sanitizeComposerAutoloader()` ensures that optional stub helpers or uninstalled optional files do not produce uncaught fatal errors during boot.
7. **Persistence & Refresh**: `persistVendor` is enabled and saved to IndexedDB settings. The overlay is immediately persisted, and Laravel caches are purged (`clearLaravelBootstrapCachePhp()`).

---

## 4. Persistence & Multi-Tenancy

### Client-Side Isolation
Every user operates in complete isolation inside their own browser's origin. No user code, files, or packages ever touch a shared server or third-party database.

### IndexedDB Snapshot Architecture
- Workspace files are persisted to IndexedDB database `laravel-playground` under object store `snapshots`.
- Settings are saved to `settings-v1` (`persistVendor: true`).
- Workspace overlays are zipped with `fflate` and saved to `overlay-v1`.
- On page load, `init()` restores the base `rootfs.zip`, re-applies the user's persisted overlay from IndexedDB, and only marks the workspace as `ready: true` once the entire vendor restoration has completed.

---

## 5. Supported Packages & Limitations

### Verified Packages
The system was verified end-to-end against:
1. **`psr/log`**: Simple PHP package. Verified with `Psr\Log\NullLogger` and `LoggerInterface`.
2. **`nesbot/carbon`**: Package with transitive dependencies (`symfony/translation`, `symfony/polyfill-time`, `carbonphp/carbon-doctrine-types`). Verified with `Carbon\Carbon::parse(...)`.
3. **`spatie/laravel-permission`**: Full Laravel integration package with service providers, models, and facades. Verified with `Spatie\Permission\Models\Role` and `PermissionRegistrar`.

### Limitations
- **Binary PHP C-Extensions**: Only extensions compiled into the WebAssembly build are available (`zip`, `phar`, `openssl`, `curl`, `mbstring`, `dom`, `libxml`, `sqlite3`, `pdo_sqlite`). Packages requiring non-compiled C-extensions (like `ext-gd`, `ext-imagick`, `ext-redis`, `ext-swoole`) cannot execute native C code in browser WASM.
- **Subprocess Build Scripts**: Composer post-install scripts that attempt to execute host CLI binaries (like `npm run build` or shell scripts) are blocked by design via `--no-scripts` and `--no-plugins`.
- **Memory Limits**: The browser WebAssembly memory limit is allocated up to 1GB. Very large package graphs (e.g. hundreds of simultaneous packages) should be installed incrementally.

---

## 6. Cloudflare Worker Deployment Guide

To deploy the production edge CORS proxy:

1. Install Wrangler CLI:
   ```bash
   npm install -g wrangler
   ```
2. Navigate to the proxy directory:
   ```bash
   cd tools/cors-proxy
   ```
3. Authenticate with Cloudflare:
   ```bash
   wrangler login
   ```
4. Deploy the worker:
   ```bash
   wrangler deploy
   ```
5. In your production build or `.env`, set:
   ```env
   VITE_COMPOSER_PROXY_URL=https://laravel-playground-composer-proxy.<your-subdomain>.workers.dev
   ```
