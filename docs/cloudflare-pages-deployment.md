# Cloudflare Pages Deployment Guide for Laravel Playground

This guide covers building, verifying, and deploying Laravel Playground on **Cloudflare Pages** using GitHub as the source repository.

---

## 1. Project Prerequisites

- **Node.js**: `20.10.0` or later (Node 20 or 22 LTS recommended).
- **Corepack**: Enabled for `pnpm 9` (`corepack pnpm` or `pnpm`).
- **Git**: Installed locally.
- **GitHub Account**: To host the source repository.
- **Cloudflare Account**: To create the Cloudflare Pages project.

---

## 2. Local Setup and Installation

Clone the repository and install dependencies using Corepack:

```bash
# Clone the repository
git clone <your-github-repo-url>
cd laravel-playground

# Install workspace dependencies
corepack pnpm install
```

---

## 3. Creating a Production Build

To build the playground static assets for production:

```bash
corepack pnpm build
```

Or target the playground app directly:

```bash
corepack pnpm --filter @laravel-playground/playground build
```

Build outputs are generated in:
```
apps/playground/dist/
```

---

## 4. Verifying the Deployment Locally

Run the deployment verification script to validate required entry points, headers, and asset size compliance:

```bash
corepack pnpm verify:deploy
```

To test the production build locally with full cross-origin isolation headers:

```bash
corepack pnpm -C apps/playground preview
```

Open the preview URL (typically `http://localhost:4173/`) and confirm in your browser DevTools Console that:

```javascript
window.crossOriginIsolated === true
```

---

## 5. Pushing the Repository to GitHub

When you are ready to push the repository to GitHub:

```bash
# 1. Initialize git if not already initialized
git init -b main

# 2. Stage verified files
git add .

# 3. Check status to ensure no local artifacts or secrets are staged
git status

# 4. Commit changes
git commit -m "chore: prepare Laravel Playground for Cloudflare Pages"

# 5. Add your GitHub remote and push
git remote add origin https://github.com/<your-username>/laravel-playground.git
git push -u origin main
```

---

## 6. Connecting GitHub to Cloudflare Pages

1. Log in to the [Cloudflare Dashboard](https://dash.cloudflare.com/).
2. In the sidebar, navigate to **Compute (Workers) > Workers & Pages**.
3. Click **Create Application** and select the **Pages** tab.
4. Click **Connect to Git** and authorize your GitHub account.
5. Select your `laravel-playground` repository and click **Begin setup**.

---

## 7. Cloudflare Pages Build Settings

Configure the deployment settings in the Cloudflare Pages setup form:

| Setting | Value |
|---|---|
| **Project name** | `laravel-playground` (or your preferred name) |
| **Production branch** | `main` |
| **Framework preset** | `None` |
| **Root directory** | `/` (leave empty or set to root `/`) |
| **Build command** | `corepack pnpm --filter @laravel-playground/playground build` |
| **Build output directory** | `apps/playground/dist` |

---

## 8. Environment Variables

Under **Environment variables (advanced)** in the Cloudflare Pages settings, configure:

| Variable | Recommended Value | Purpose |
|---|---|---|
| `NODE_VERSION` | `20` | Ensures Cloudflare build container runs Node.js 20 |
| `PNPM_VERSION` | `9` | Pins pnpm version in build environment |
| `VITE_COMPOSER_PROXY_URL` | *(Optional)* URL of deployed CORS proxy worker | Routes Composer packagist searches and package downloads in production |
| `VITE_BROWSER_RUNTIME_URL` | *(Optional)* Origin of browser build container | Only required if using the experimental browser Linux build spike |

---

## 9. Cross-Origin Isolation Requirements

Both **Vivari** (for browser-based Node.js and npm execution) and **PHP-WASM** require Cross-Origin Isolation (`SharedArrayBuffer` support).

This repository includes a static headers configuration at `apps/playground/public/_headers` which is automatically copied to `apps/playground/dist/_headers` during build:

```text
/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  Cross-Origin-Resource-Policy: cross-origin
  Permissions-Policy: cross-origin-isolated=(self)

/assets/*
  Cross-Origin-Resource-Policy: cross-origin
  Access-Control-Allow-Origin: *

/vendor/*
  Cross-Origin-Resource-Policy: cross-origin
  Access-Control-Allow-Origin: *
```

When deployed to Cloudflare Pages, verify that:
1. The site is loaded over **HTTPS**.
2. DevTools Console returns `window.crossOriginIsolated === true`.

---

## 10. Runtime Asset Requirements

The production deployment requires the following assets in `apps/playground/dist/`:

- **HTML & Service Worker**: `index.html`, `sw.js` (PWA Service Worker for Laravel preview interception).
- **Headers & Manifest**: `_headers`, `manifest.webmanifest`.
- **Laravel Filesystem**: `rootfs.zip` (base Laravel 12 rootfs), `rootfs-sample.json` (fallback stub).
- **Composer Runtime**: `composer.zip` and `composer.phar` (official Composer 2.10.3 runner in PHP-WASM).
- **Vivari npm Runtime**: `vendor/npm-pack.bin`, `vendor/pnpm-pack.bin`, `vendor/yarn-pack.bin`, `vendor/corepack-pack.bin`, and worker scripts in `assets/`.
- **PHP-WASM Binaries**: `assets/php_8_3-*.wasm` and `assets/worker-thread-*.js`.

---

## 11. Cloudflare Pages Asset Size Limits & Solutions

Cloudflare Pages Free and Pro plans have a **25 MiB maximum file size limit** for static assets:

- **PHP 8.3 WASM (`php_8_3.wasm`)**: Complies with the limit (~23.9 MiB).
- **Laravel Base Filesystem (`rootfs.zip`)**: Complies with the limit (~7.65 MiB).
- **Composer & Vivari Bundles**: Comply with the limit (< 4 MiB each).

### Oversized Asset Notice:
During build, `@php-wasm/web` bundles internationalization data and multi-version fallbacks:
- `assets/icu-*.dat`: ~29.36 MiB (+4.36 MiB over 25 MiB limit)
- `assets/php_8_4-*.wasm`: ~25.46 MiB (+0.46 MiB over limit)
- `assets/php_8_5-*.wasm`: ~26.70 MiB (+1.70 MiB over limit)

### Solutions for Assets > 25 MiB on Cloudflare:
1. **Cloudflare R2 Bucket (Recommended)**: Upload the oversized binary files to an R2 bucket (or S3-compatible storage with CDN) and configure a custom domain or Cloudflare Worker route to serve them.
2. **Cloudflare Enterprise**: Enterprise Pages projects support larger file limits up to 100 MiB.
3. **Targeted PHP Build**: If only PHP 8.3 without ICU data is required, configure `@php-wasm` loader options accordingly.

---

## 12. Common Issues and Fixes

### 1. `window.crossOriginIsolated` is `false`
- **Cause**: Missing COOP/COEP headers or the site is loaded over HTTP instead of HTTPS.
- **Fix**: Check `_headers` in deployment output. Verify you are using HTTPS. Ensure no browser extensions (like adblockers or privacy shields) are stripping response headers.

### 2. Laravel Preview Shows 404 or SW Not Active
- **Cause**: Service worker registration has not yet completed or was unregistered.
- **Fix**: Reload the main playground page once to allow `sw.js` to claim the scope. Check the header status to confirm `SW: active`.

### 3. Composer Package Downloads Blocked by CORS
- **Cause**: Packagist API (`repo.packagist.org`) or GitHub release archives block browser origins.
- **Fix**: Deploy the included CORS proxy in `tools/cors-proxy` to Cloudflare Workers and set `VITE_COMPOSER_PROXY_URL=https://<your-worker>.workers.dev` in Pages environment variables.

### 4. Build Fails with `Asset exceeds 25 MiB limit`
- **Cause**: Cloudflare Pages free tier blocks assets exceeding 25 MiB.
- **Fix**: Run `npm run verify:deploy` locally to inspect the largest files. Offload binaries > 25 MiB to Cloudflare R2 as described in Section 11.
