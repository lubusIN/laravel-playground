#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

function findIcuDat() {
  try {
    const pkgPath = require.resolve("@php-wasm/web/package.json", { paths: [path.join(ROOT, "apps", "playground"), ROOT] });
    const p = path.join(path.dirname(pkgPath), "shared", "icu.dat");
    if (fs.existsSync(p)) return p;
  } catch {}
  const candidates = [
    path.join(ROOT, "apps", "playground", "node_modules", "@php-wasm", "web", "shared", "icu.dat"),
    path.join(ROOT, "node_modules", ".pnpm", "@php-wasm+web@3.1.1", "node_modules", "@php-wasm", "web", "shared", "icu.dat")
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  // Fallback search in pnpm store
  const pnpmRoot = path.join(ROOT, "node_modules", ".pnpm");
  if (fs.existsSync(pnpmRoot)) {
    const entries = fs.readdirSync(pnpmRoot);
    for (const e of entries) {
      if (e.startsWith("@php-wasm+web@")) {
        const p = path.join(pnpmRoot, e, "node_modules", "@php-wasm", "web", "shared", "icu.dat");
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return null;
}

const icuPath = findIcuDat();
if (!icuPath) {
  console.error("❌ Could not find node_modules/@php-wasm/web/shared/icu.dat");
  console.error("   Run `corepack pnpm install` first.");
  process.exit(1);
}

const fileBuffer = fs.readFileSync(icuPath);
const sizeBytes = fileBuffer.length;
const hash = crypto.createHash("sha256").update(fileBuffer).digest("hex");
const shortHash = hash.slice(0, 8);
const immutableFilename = `icu-74l-${shortHash}.dat`;

// Ensure assets/r2 directory exists and prepare the versioned file
const r2Dir = path.join(ROOT, "assets", "r2");
fs.mkdirSync(r2Dir, { recursive: true });
const targetPath = path.join(r2Dir, immutableFilename);
fs.writeFileSync(targetPath, fileBuffer);

console.log("==================================================");
console.log("  PHP-WASM ICU 74 Data Preparation for Cloudflare R2");
console.log("==================================================\n");

console.log(`Source File:     ${icuPath}`);
console.log(`File Size:       ${(sizeBytes / (1024 * 1024)).toFixed(2)} MiB (${sizeBytes.toLocaleString()} bytes)`);
console.log(`SHA-256 Hash:    ${hash}`);
console.log(`Staged Artifact: ${path.relative(ROOT, targetPath)}\n`);

console.log("--- 1. Cloudflare R2 Upload Command ---");
console.log(`Run this command with Wrangler to upload to your R2 bucket:\n`);
console.log(`  npx wrangler r2 object put <YOUR_R2_BUCKET>/assets/${immutableFilename} \\`);
console.log(`    --file=${path.relative(ROOT, targetPath)} \\`);
console.log(`    --content-type=application/octet-stream\n`);

console.log("--- 2. Required R2 Bucket CORS Configuration ---");
console.log("Apply this CORS policy to your Cloudflare R2 bucket so Pages can fetch it with cross-origin isolation:");
console.log(`
[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["Content-Length", "Content-Type", "ETag"],
    "MaxAgeSeconds": 86400
  }
]
`);

console.log("--- 3. Cloudflare Pages Environment Variable ---");
console.log("Set this environment variable in your Cloudflare Pages dashboard or .env:");
console.log(`\n  VITE_ICU_DATA_URL=https://<your-r2-domain-or-public-bucket>/assets/${immutableFilename}\n`);

console.log("==================================================");
