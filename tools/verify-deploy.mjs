#!/usr/bin/env node
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.resolve(ROOT, "apps", "playground", "dist");

const CLOUDFLARE_PAGES_MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB = 26,214,400 bytes
const CLOUDFLARE_PAGES_MAX_FILES = 20_000;

function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KiB", "MiB", "GiB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
}

function walkDir(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDir(fullPath));
    } else if (entry.isFile()) {
      const stat = fs.statSync(fullPath);
      results.push({
        fullPath,
        relPath: path.relative(DIST, fullPath).replace(/\\/g, "/"),
        size: stat.size
      });
    }
  }
  return results;
}

console.log("==================================================");
console.log("  Laravel Playground: Cloudflare Pages Deployment Verification");
console.log("==================================================\n");

// 1. Verify build output exists
if (!fs.existsSync(DIST)) {
  console.error("❌ ERROR: Output directory does not exist: apps/playground/dist");
  console.error("   Run a production build first: corepack pnpm build\n");
  process.exit(1);
}

const files = walkDir(DIST);
const totalFiles = files.length;
const totalBytes = files.reduce((acc, f) => acc + f.size, 0);

console.log(`📁 Deployment Directory: ${path.relative(ROOT, DIST)}`);
console.log(`📊 Total Files:          ${totalFiles.toLocaleString()} (Pages limit: ${CLOUDFLARE_PAGES_MAX_FILES.toLocaleString()})`);
console.log(`📦 Total Uncompressed:   ${formatBytes(totalBytes)}\n`);

let hasErrors = false;
let hasWarnings = false;

// 2. Check essential entry points & headers
console.log("--- Checking Essential Entry Points & Config ---");

function checkFile(relPath, required = true) {
  const exists = fs.existsSync(path.join(DIST, relPath));
  if (exists) {
    const stat = fs.statSync(path.join(DIST, relPath));
    console.log(`  ✅ ${relPath} (${formatBytes(stat.size)})`);
    return true;
  }
  if (required) {
    console.error(`  ❌ MISSING CRITICAL ASSET: ${relPath}`);
    hasErrors = true;
  } else {
    console.warn(`  ⚠️ MISSING OPTIONAL ASSET: ${relPath}`);
    hasWarnings = true;
  }
  return false;
}

checkFile("index.html");
checkFile("_headers");
checkFile("sw.js");
checkFile("manifest.webmanifest");
checkFile("rootfs.zip");
if (checkFile("rootfs-13.x.zip")) {
  const checksum = createHash("sha256").update(fs.readFileSync(path.join(DIST, "rootfs-13.x.zip"))).digest("hex");
  const expectedChecksum = fs.readFileSync(path.join(ROOT, "assets", "laravel-base", "rootfs-13.x.sha256"), "utf8").trim();
  if (checksum !== expectedChecksum) {
    console.error("  ❌ rootfs-13.x.zip does not match the pinned starter checksum.");
    hasErrors = true;
  }
}
checkFile("rootfs-sample.json");
checkFile("composer.zip");
checkFile("composer.phar");
checkFile("artisan-page-12.x.json");
checkFile("artisan-page-13.x.json", false);

// Check headers content
const headersPath = path.join(DIST, "_headers");
if (fs.existsSync(headersPath)) {
  const content = fs.readFileSync(headersPath, "utf-8");
  const hasCoop = content.includes("Cross-Origin-Opener-Policy: same-origin");
  const hasCoep = content.includes("Cross-Origin-Embedder-Policy: require-corp");
  const hasCorp = content.includes("Cross-Origin-Resource-Policy: cross-origin");
  if (hasCoop && hasCoep && hasCorp) {
    console.log("  ✅ _headers includes COOP, COEP, and CORP configuration");
  } else {
    console.warn("  ⚠️ _headers is missing one or more isolation headers (COOP / COEP / CORP)");
    hasWarnings = true;
  }
}

// 3. Check Vivari runtime assets
console.log("\n--- Checking Vivari & npm Runtime Assets ---");
checkFile("vendor/npm-pack-r2.bin");
checkFile("vendor/corepack-pack.bin");
checkFile("vendor/pnpm-pack-r2.bin");
checkFile("vendor/yarn-pack.bin");
checkFile("assets/kernel-worker-BA3cFdCA-packs-r2.js");

const hasVivariWorker = files.some((f) => f.relPath.includes("process-worker") || f.relPath.includes("kernel-worker"));
if (hasVivariWorker) {
  console.log("  ✅ Vivari process/kernel workers bundled");
} else {
  console.error("  ❌ Missing Vivari workers in dist/assets");
  hasErrors = true;
}

// 4. Check PHP-WASM runtime assets
console.log("\n--- Checking PHP-WASM Runtime Assets ---");
const hasPhp83Wasm = files.some((f) => f.relPath.includes("php_8_3") && f.relPath.endsWith(".wasm"));
const hasPhp84Wasm = files.some((f) => f.relPath.includes("php_8_4") && (f.relPath.endsWith(".wasm") || f.relPath.includes("asyncify")));
const hasPhpWorker = files.some((f) => f.relPath.includes("worker-thread") && f.relPath.endsWith(".js"));
if (hasPhp83Wasm) {
  console.log("  ✅ PHP 8.3 WASM binary present");
} else {
  console.error("  ❌ Missing PHP 8.3 WASM binary in dist/assets");
  hasErrors = true;
}
if (hasPhp84Wasm) {
  console.log("  ✅ PHP 8.4 WASM binaries present (JSPI + split Asyncify)");
} else {
  console.error("  ❌ Missing PHP 8.4 WASM binary in dist/assets");
  hasErrors = true;
}
if (hasPhpWorker) {
  console.log("  ✅ PHP-WASM worker thread bundled");
} else {
  console.error("  ❌ Missing worker-thread in dist/assets");
  hasErrors = true;
}

const hasIcuSplit1 = files.some((f) => f.relPath.includes("icu-74l") && f.relPath.includes("part1"));
const hasIcuSplit2 = files.some((f) => f.relPath.includes("icu-74l") && f.relPath.includes("part2"));
if (hasIcuSplit1 && hasIcuSplit2) {
  console.log("  ✅ Same-origin ICU 74 data split parts bundled (< 25 MiB each)");
} else {
  console.log("  ℹ️ Same-origin ICU split parts omitted; CDN / R2 delivery active");
}

// 4b. Verify production Service Worker path in main app bundle (must not reference /sw-dev.js)
const appBundle = files.find((f) => /^assets\/app-[^/]+\.js$/.test(f.relPath));
if (appBundle) {
  const bundleContent = fs.readFileSync(appBundle.fullPath, "utf-8");
  if (bundleContent.includes('"/sw-dev.js"')) {
    console.error("  ❌ Production app bundle references '/sw-dev.js' (built with DEV=true / NODE_ENV=development).");
    hasErrors = true;
  } else {
    console.log("  ✅ Production app bundle configured for production Service Worker (/sw.js)");
  }
}

// 5. Check Cloudflare Pages 25 MiB File Limit
console.log("\n--- Cloudflare Pages Static Asset Limit Audit (Max 25 MiB / file) ---");
const exceeding = files.filter((f) => f.size > CLOUDFLARE_PAGES_MAX_FILE_BYTES);

if (exceeding.length === 0) {
  console.log("  ✅ All assets comply with the 25 MiB single-file limit!");
} else {
  console.error(`  ❌ Found ${exceeding.length} asset(s) exceeding Cloudflare Pages 25 MiB limit:`);
  for (const f of exceeding) {
    const diff = f.size - CLOUDFLARE_PAGES_MAX_FILE_BYTES;
    console.error(`     • ${f.relPath}: ${formatBytes(f.size)} (+${formatBytes(diff)} over limit)`);
  }
  console.error("\n  ℹ️ Cloudflare Pages Free/Pro plans reject static files > 25 MiB.");
  console.error("     Configure VITE_ICU_DATA_URL to host oversized binaries on Cloudflare R2.");
  hasErrors = true;
}

// 6. Top Largest Assets
console.log("\n--- Top 10 Largest Assets ---");
const sorted = [...files].sort((a, b) => b.size - a.size).slice(0, 10);
for (let i = 0; i < sorted.length; i++) {
  const f = sorted[i];
  const tag = f.size > CLOUDFLARE_PAGES_MAX_FILE_BYTES ? "⚠️ >25MiB" : "✅ OK";
  console.log(`  ${String(i + 1).padStart(2)}. ${tag.padEnd(9)} ${formatBytes(f.size).padStart(10)}  ${f.relPath}`);
}

console.log("\n==================================================");
if (hasErrors) {
  console.error("❌ DEPLOYMENT VERIFICATION FAILED: Critical assets missing.");
  process.exit(1);
} else if (hasWarnings) {
  console.log("⚠️ DEPLOYMENT VERIFICATION PASSED WITH WARNINGS.");
  console.log("   Review the asset limit warnings above prior to connecting Pages.");
  process.exit(0);
} else {
  console.log("✅ DEPLOYMENT VERIFICATION PASSED: Ready for Cloudflare Pages!");
  process.exit(0);
}
