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
| `VITE_ICU_DATA_URL` | **Required for Production** | Full public/custom domain URL to ICU 74 data file hosted on Cloudflare R2 (see Section 11) |
| `VITE_COMPOSER_PROXY_URL` | *(Optional)* URL of deployed CORS proxy worker | Routes Composer packagist searches and package downloads in production |
| `VITE_BROWSER_RUNTIME_URL` | *(Optional)* Origin of browser build container | Only required if using the experimental browser Linux build spike |

> **Important**: The production build (`pnpm build`) will intentionally fail with an informative error if `VITE_ICU_DATA_URL` is omitted, preventing accidental deployments of incomplete builds. In local development (`pnpm dev`), the Vite server serves ICU data automatically from local dependencies.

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
- **Vivari package managers** use `vendor/npm-pack-r2.bin`, `vendor/pnpm-pack-r2.bin`, `vendor/yarn-pack.bin`, `vendor/corepack-pack.bin` and worker scripts in `assets/`. [Archive generation](../tools/vivari-packs/README.md)
- **PHP-WASM Binaries**: `assets/php_8_3-*.wasm` and `assets/worker-thread-*.js`.

---

## 11. Hosting Oversized Runtime Assets on Cloudflare R2 (ICU 74 Data)

Cloudflare Pages Free and Pro plans enforce a **25 MiB maximum file size limit** for static assets.

### Asset Size Breakdown

| Asset | Size | Status | Notes |
|---|---|---|---|
| `php_8_3.wasm` | ~23.90 MiB | ✅ Within 25 MiB limit | Main PHP 8.3 WebAssembly runtime |
| `rootfs.zip` | ~7.65 MiB | ✅ Within 25 MiB limit | Laravel 12 base filesystem |
| `composer.zip` / `phar` | ~3.8 MiB | ✅ Within 25 MiB limit | Composer 2.10.3 runtime |
| `icu.dat` (ICU 74 data) | **29.36 MiB** (30,782,896 bytes) | ⚠️ Exceeds 25 MiB limit | Required by PHP `intl` extension |

> **Note on PHP 8.4 / 8.5**: In development, `@php-wasm/web` dynamically references PHP 8.4 (25.5 MiB) and PHP 8.5 (26.7 MiB) binaries. The build configuration stubs these unused multi-version fallbacks (`src/shims/php-wasm-8-*-stub.ts`), keeping the output bundle focused on PHP 8.3 and under 25 MiB.

### Step-by-Step Cloudflare R2 Setup for ICU Data

To support the PHP `intl` extension (and classes like `IntlDateFormatter`) without exceeding Pages' 25 MiB limit, the exact ICU binary data is hosted on Cloudflare R2 and fetched dynamically at runtime.

#### Step 1: Stage the Versioned ICU Asset Locally

Run the staging script:

```bash
node tools/prepare-r2-icu.mjs
```

This script:
1. Locates the exact ICU data file from `@php-wasm/web`.
2. Verifies the SHA-256 checksum (`dc778b9ffe18ed319ad3fb70754f80e51cf7b6dbfff38fc0c0a5f27bb5463dad`).
3. Stages the immutable, content-addressed artifact at `assets/r2/icu-74l-dc778b9f.dat`.

#### Step 2: Create a Cloudflare R2 Bucket

1. In the Cloudflare Dashboard, navigate to **R2 Storage > Overview**.
2. Click **Create bucket**.
3. Name your bucket (e.g. `laravel-playground-assets`) and select your preferred location.

#### Step 3: Configure Domain Access for the R2 Bucket

Under bucket **Settings > Public Access**:
- **Option A (Recommended — Custom Domain)**: Connect a custom domain (e.g., `assets.your-playground-domain.com`).
- **Option B (R2.dev Subdomain)**: Enable the R2.dev public URL if custom domains are not configured.

#### Step 4: Configure CORS on the R2 Bucket

In the bucket **Settings > CORS Policy**, add the following JSON policy so the browser and web workers can fetch the binary file with Cross-Origin Resource Sharing:

```json
[
  {
    "AllowedOrigins": [
      "https://*.pages.dev",
      "https://<your-custom-playground-domain>.com",
      "http://localhost:5173",
      "http://localhost:4173"
    ],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["Content-Length", "Content-Type", "ETag"],
    "MaxAgeSeconds": 86400
  }
]
```

*(You may use `"AllowedOrigins": ["*"]` if you prefer open access for public static assets).*

#### Step 5: Configure Cross-Origin-Resource-Policy (CORP)

Because Pages runs with `Cross-Origin-Embedder-Policy: require-corp` (needed for `SharedArrayBuffer`), cross-origin asset requests must include a `Cross-Origin-Resource-Policy: cross-origin` header.

If using a Cloudflare Custom Domain:
1. Go to your zone in the Cloudflare Dashboard.
2. Navigate to **Rules > Transform Rules > Modify Response Header**.
3. Create a rule matching hostname `assets.your-playground-domain.com`:
   - Header Name: `Cross-Origin-Resource-Policy`
   - Value: `cross-origin`

#### Step 6: Upload the ICU Asset to R2

Upload using Wrangler CLI:

```bash
npx wrangler r2 object put <YOUR_R2_BUCKET>/assets/icu-74l-dc778b9f.dat \
  --file=assets/r2/icu-74l-dc778b9f.dat \
  --content-type=application/octet-stream
```

Or upload manually in the Cloudflare Dashboard:
- Path: `assets/icu-74l-dc778b9f.dat`
- Content-Type: `application/octet-stream`

#### Step 7: Verify the Uploaded Asset

Verify that the remote asset returns HTTP 200, matching byte length and SHA-256 hash:

```bash
curl -sI https://<your-r2-domain>/assets/icu-74l-dc778b9f.dat
curl -s https://<your-r2-domain>/assets/icu-74l-dc778b9f.dat | shasum -a 256
```

Expected output:
```text
dc778b9ffe18ed319ad3fb70754f80e51cf7b6dbfff38fc0c0a5f27bb5463dad  -
```

#### Step 8: Set `VITE_ICU_DATA_URL` in Cloudflare Pages

In your Cloudflare Pages project:
1. Navigate to **Settings > Environment variables**.
2. Add:
   - **Variable**: `VITE_ICU_DATA_URL`
   - **Value**: `https://<your-r2-domain>/assets/icu-74l-dc778b9f.dat`
3. Trigger a new deployment.

### Future Upgrades: Updating the ICU Asset

When upgrading `@php-wasm/web`:
1. Run `node tools/prepare-r2-icu.mjs` to detect if the ICU version or hash changed.
2. If the hash changed, upload the new versioned file (`icu-<version>-<newhash>.dat`) to R2.
3. Update `VITE_ICU_DATA_URL` in Pages environment variables.
4. Old deployments and builds remain unaffected because filenames are content-addressed and immutable.

---

## 12. Common Issues and Fixes

### 1. Build Fails with `VITE_ICU_DATA_URL is required`
- **Cause**: Production build did not receive the `VITE_ICU_DATA_URL` environment variable.
- **Fix**: Follow Section 11 to set `VITE_ICU_DATA_URL` in Cloudflare Pages or in your local `.env`.

### 2. `window.crossOriginIsolated` is `false`
- **Cause**: Missing COOP/COEP headers or the site is loaded over HTTP instead of HTTPS.
- **Fix**: Check `_headers` in deployment output. Verify you are using HTTPS. Ensure no browser extensions (like adblockers or privacy shields) are stripping response headers.

### 3. PHP Intl or ICU Data Fails to Load
- **Cause**: The R2 URL is blocked by CORS or missing `Cross-Origin-Resource-Policy: cross-origin`.
- **Fix**: Check the browser DevTools Console for fetch errors on `icu-74l-*.dat`. Ensure R2 CORS allows your Pages origin and response headers include `Cross-Origin-Resource-Policy: cross-origin`.

### 4. Laravel Preview Shows 404 or SW Not Active
- **Cause**: Service worker registration has not yet completed or was unregistered.
- **Fix**: Reload the main playground page once to allow `sw.js` to claim the scope. Check the header status to confirm `SW: active`.

### 5. Composer Package Downloads Blocked by CORS
- **Cause**: Packagist API (`repo.packagist.org`) or GitHub release archives block browser origins.
- **Fix**: Deploy the included CORS proxy in `tools/cors-proxy` to Cloudflare Workers and set `VITE_COMPOSER_PROXY_URL=https://<your-worker>.workers.dev` in Pages environment variables.

---

## 13. Dedicated Deployment Mode (Optional)

To deploy Playground for Laravel as a single-application demo (for example, `https://playground.example.com/`), set these build-time environment variables in Cloudflare Pages:

| Variable | Example | Purpose |
|---|---|---|
| `VITE_PLAYGROUND_MODE` | `dedicated` | Locks the deployment to one repository and hides multi-project controls. |
| `VITE_PLAYGROUND_REPOSITORY` | `owner/repo` | Target GitHub repository. |
| `VITE_PLAYGROUND_RELEASE_TRACKING` | `pinned` or `latest` | Follow a pinned release tag/commit (`pinned`) or the default release in `playground-releases.json` (`latest`). |
| `VITE_PLAYGROUND_REF` | `v3.2.0` | Release tag or full 40-character commit SHA when `pinned`. |
| `VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN` | `https://playground.example.com` | Exact HTTPS origin for dedicated preview trust. |
| `VITE_PLAYGROUND_PREBUILT_ACTIVATION` | `true` | Enables application release-based prepared workspace delivery via `/__prebuilt_release__`. |

For public repositories using `.github/workflows/playground-prebuilt.yml`, no runtime GitHub personal access token or manual `PLAYGROUND_PREBUILT_RELEASES` JSON binding is required. See [tools/prebuilt-workspace/README.md](../tools/prebuilt-workspace/README.md) for release publishing details.


