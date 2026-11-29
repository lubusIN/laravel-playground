import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const BUILD_DIR = path.join(ROOT, "assets", "laravel-base", ".build");

// Must match the PHP WASM runtime version used by the playground.
// We set Composer's platform.php so it selects dependency versions compatible with this PHP.
const PHP_PLATFORM = "8.3.0";
const ADMINER_VERSION = "4.8.1";

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "inherit", ...opts });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} exited with code ${code}`));
    });
  });
}

function runCapture(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += String(c)));
    child.stderr.on("data", (c) => (stderr += String(c)));
    child.on("exit", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} ${args.join(" ")} exited with code ${code}\n${stderr || stdout}`));
    });
  });
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function argFlag(name) {
  return process.argv.includes(name);
}

async function copyDir(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const e of entries) {
    const from = path.join(src, e.name);
    const to = path.join(dest, e.name);
    if (e.isDirectory()) await copyDir(from, to);
    else if (e.isSymbolicLink()) {
      const link = await fs.readlink(from);
      await fs.symlink(link, to);
    } else {
      await fs.copyFile(from, to);
    }
  }
}

async function ensureEnvFiles(projectDir) {
  const env = path.join(projectDir, ".env");
  const envExample = path.join(projectDir, ".env.example");
  if (!(await exists(env)) && (await exists(envExample))) {
    await fs.copyFile(envExample, env);
  }
}

async function downloadText(url) {
  const maxRedirects = 5;
  const headers = { "user-agent": "laravel-playground-build-base-image" };

  const fetchOnce = (u, redirectsLeft) =>
    new Promise((resolve, reject) => {
      const isHttps = String(u).startsWith("https://");
      const mod = isHttps ? https : http;

      const req = mod.request(
        u,
        {
          method: "GET",
          headers: {
            ...headers,
            // Prefer no compression so we can treat the response as plain text.
            // (Some hosts still compress; we handle common encodings below.)
            "accept-encoding": "identity"
          }
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const loc = res.headers.location;

          if (status >= 300 && status < 400 && loc) {
            res.resume();
            if (redirectsLeft <= 0) return reject(new Error(`GET ${u} exceeded redirect limit`));
            const next = new URL(loc, u).toString();
            return resolve(fetchOnce(next, redirectsLeft - 1));
          }

          if (status < 200 || status >= 300) {
            res.resume();
            return reject(new Error(`GET ${u} failed: ${status}`));
          }

          const chunks = [];
          res.on("data", (c) => chunks.push(Buffer.from(c)));
          res.on("end", () => {
            try {
              const buf = Buffer.concat(chunks);
              const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
              if (!enc || enc === "identity") return resolve(buf.toString("utf8"));
              if (enc.includes("gzip")) return resolve(zlib.gunzipSync(buf).toString("utf8"));
              if (enc.includes("deflate")) return resolve(zlib.inflateSync(buf).toString("utf8"));
              if (enc.includes("br")) return resolve(zlib.brotliDecompressSync(buf).toString("utf8"));
              // Unknown encoding: fall back to utf8.
              return resolve(buf.toString("utf8"));
            } catch (e) {
              return reject(e);
            }
          });
        }
      );

      req.on("error", reject);
      req.end();
    });

  return await fetchOnce(url, maxRedirects);
}

async function tryDownloadWithCurl(url, destPath) {
  try {
    // Most macOS/Linux installs have curl; it tends to handle TLS/proxies better than a bare Node request.
    // We use -f to fail on HTTP errors and -L to follow redirects.
    await runCapture("curl", ["-fsSL", "-L", url, "-o", destPath]);
    return true;
  } catch {
    return false;
  }
}

function looksLikePhpSource(text) {
  const t = String(text ?? "").trimStart();
  // Handle a possible UTF-8 BOM.
  const s = t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
  return s.startsWith("<?php");
}

async function installAdminerTools(projectDir) {
  const toolsDir = path.join(projectDir, "public", "__tools__");
  await fs.mkdir(toolsDir, { recursive: true });

  const wrapperPath = path.join(toolsDir, "adminer.php");
  const corePath = path.join(toolsDir, "adminer-core.php");

  // Always write the wrapper (it can show a helpful message if core is missing).
  const wrapper = `<?php
// Adminer wrapper for Laravel Playground (SQLite).
// The SQLite DB file is: /workspace/database/database.sqlite
header('Content-Type: text/html; charset=utf-8');

$dbPath = '/workspace/database/database.sqlite';
@mkdir(dirname($dbPath), 0777, true);
if (!file_exists($dbPath)) { @touch($dbPath); }

// Keep Adminer UI clean in a WASM sandbox; warnings are usually not actionable for users.
error_reporting(E_ALL & ~E_WARNING & ~E_NOTICE & ~E_DEPRECATED);
@ini_set('display_errors', '0');
@ini_set('html_errors', '0');
@set_error_handler(function ($errno) {
  // Swallow common non-fatal noise that otherwise clutters the UI in sandboxed environments.
  return in_array($errno, [E_WARNING, E_NOTICE, E_DEPRECATED, E_USER_DEPRECATED, E_USER_NOTICE, E_STRICT], true);
});

// Force SQLite driver + DB path via query param so Adminer doesn't default to MySQL.
//
// Some sandboxed SAPIs may not populate $_GET; fall back to parsing QUERY_STRING/REQUEST_URI.
if (!isset($_GET['sqlite'])) {
  $qs = $_SERVER['QUERY_STRING'] ?? '';
  if (!is_string($qs) || $qs === '') {
    $ru = $_SERVER['REQUEST_URI'] ?? '';
    if (is_string($ru)) {
      $pos = strpos($ru, '?');
      if ($pos !== false) $qs = substr($ru, $pos + 1);
    }
  }
  if (is_string($qs) && $qs !== '') {
    $tmp = [];
    @parse_str($qs, $tmp);
    if (isset($tmp['sqlite']) && is_string($tmp['sqlite']) && $tmp['sqlite'] !== '') {
      $_GET['sqlite'] = $tmp['sqlite'];
    }
  }
}
if (!isset($_GET['sqlite']) || !is_string($_GET['sqlite']) || $_GET['sqlite'] === '') {
  $_GET['sqlite'] = $dbPath;
}

// Ensure the Adminer session works (Adminer uses PHP sessions for auth + messages).
$sessionDir = '/workspace/storage/framework/sessions/adminer';
@mkdir($sessionDir, 0777, true);
@ini_set('session.save_path', $sessionDir);
@ini_set('session.use_strict_mode', '0');
@ini_set('session.use_only_cookies', '0');
if (function_exists('session_status') && session_status() !== PHP_SESSION_ACTIVE) {
  @session_start();
}

// Make Adminer behave like an SQLite inspector by default:
// - no username/password prompt
// - always clear any stored password (SQLite in Adminer does not use a password)
// - auto-auth into the sandboxed SQLite file
if (!array_key_exists('username', $_GET)) $_GET['username'] = '';
// Adminer uses the db query param to select a database. For SQLite, that value is the file path.
if (!array_key_exists('db', $_GET) || !is_string($_GET['db']) || $_GET['db'] === '') $_GET['db'] = (string) ($_GET['sqlite'] ?? $dbPath);
if (isset($_SESSION) && is_array($_SESSION)) {
  $driver = 'sqlite';
  $server = (string) ($_GET['sqlite'] ?? $dbPath);
  $user = (string) ($_GET['username'] ?? '');
  if (!isset($_SESSION['pwds'])) $_SESSION['pwds'] = [];
  if (!isset($_SESSION['db'])) $_SESSION['db'] = [];

  // Force empty password to avoid Adminer's "without a password" guard.
  $_SESSION['pwds'][$driver][$server][$user] = '';
  $_SESSION['db'][$driver][$server][$user][''] = true;

  // Clear permanent-login cookie if present (can reintroduce stored passwords).
  if (isset($_COOKIE['adminer_permanent'])) {
    @setcookie('adminer_permanent', '', time() - 3600, '/');
    $_COOKIE['adminer_permanent'] = '';
  }
}

// Adminer customization hook: always force SQLite credentials (password must be empty for SQLite).
function adminer_object() {
  return new class extends Adminer {
    function login($_e, $F) {
      // Allow empty passwords for SQLite (it doesn't support passwords).
      return true;
    }

    function credentials() {
      $dbPath = '/workspace/database/database.sqlite';
      $server = $_GET['sqlite'] ?? $dbPath;
      if (!is_string($server) || $server === '') $server = $dbPath;
      return array($server, '', '');
    }

    function database() {
      return '';
    }

    function loginFormField($name, $heading, $field) {
      if ($name === 'server' || $name === 'username' || $name === 'password' || $name === 'db') return '';
      return $heading . $field;
    }
  };
}

$core = __DIR__ . '/adminer-core.php';
if (!file_exists($core)) {
  http_response_code(503);
  echo '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="font-family: ui-sans-serif, system-ui; padding: 24px;">';
  echo '<h1 style="margin:0 0 8px 0;">Adminer is not installed</h1>';
  echo '<p style="margin:0 0 12px 0;">Rebuild <code>rootfs.zip</code> (it downloads Adminer during <code>pnpm base-image</code>).</p>';
  echo '<p style="margin:0 0 12px 0;">SQLite file: <code>/workspace/database/database.sqlite</code></p>';
  echo '</body></html>';
  exit;
}

require $core;
`;
  await fs.writeFile(wrapperPath, wrapper, "utf8");
  await fs.copyFile(
    path.join(ROOT, "apps", "playground", "public", "licenses", "Adminer-Apache-2.0.txt"),
    path.join(toolsDir, "adminer-LICENSE.txt")
  );

  // Download Adminer core if missing (or if the user wants a fresh copy via --clean).
  if (await exists(corePath)) return;

  const urls = [
    // Prefer raw sources (often less redirection/compression).
    `https://raw.githubusercontent.com/vrana/adminer/v${ADMINER_VERSION}/adminer/adminer.php`,
    `https://github.com/vrana/adminer/raw/v${ADMINER_VERSION}/adminer/adminer.php`,
    `https://github.com/vrana/adminer/releases/download/v${ADMINER_VERSION}/adminer-${ADMINER_VERSION}.php`,
    `https://www.adminer.org/static/download/${ADMINER_VERSION}/adminer-${ADMINER_VERSION}.php`,
    "https://www.adminer.org/latest.php"
  ];

  for (const url of urls) {
    console.log(`Downloading Adminer from ${url}`);

    // Prefer curl if available. If the downloaded file isn't valid PHP, try next URL.
    const okCurl = await tryDownloadWithCurl(url, corePath);
    if (okCurl) {
      try {
        const text = await fs.readFile(corePath, "utf8");
        if (looksLikePhpSource(text)) {
          console.log(`Adminer installed (curl): ${path.relative(ROOT, corePath)}`);
          return;
        }
        console.warn("curl download did not look like PHP source; removing and trying next source.");
        await fs.rm(corePath, { force: true });
      } catch {
        // ignore and try node fetch
      }
    }

    // Fallback to Node HTTP(S) with basic decompression support.
    try {
      const text = await downloadText(url);
      if (!looksLikePhpSource(text)) {
        console.warn("Downloaded file did not look like PHP source; trying next source.");
        continue;
      }
      await fs.writeFile(corePath, text, "utf8");
      console.log(`Adminer installed: ${path.relative(ROOT, corePath)}`);
      return;
    } catch (e) {
      console.warn(String(e));
    }
  }

  console.warn("Could not download Adminer (continuing without it).");
}

async function zipProject({ projectDir, outZip }) {
  await fs.mkdir(path.dirname(outZip), { recursive: true });
  if (await exists(outZip)) await fs.rm(outZip, { force: true });

  console.log(`Zipping to ${outZip}`);
  await run(
    "zip",
    [
      "-qr",
      outZip,
      ".",
      "-x",
      "**/.git/**",
      "-x",
      "**/.github/**",
      "-x",
      "**/node_modules/**",
      "-x",
      "**/storage/logs/**",
      "-x",
      "**/storage/framework/views/**",
      "-x",
      "**/storage/framework/cache/**"
    ],
    { cwd: projectDir }
  );
}

async function buildTarget(target, { clean = false } = {}) {
  const projectDir = path.join(BUILD_DIR, target.dirName);
  const composerProject = target.composerProject;
  const phpPlatform = target.phpPlatform;
  const outZip = target.outZip;

  console.log(`\n=== Building base image for Laravel ${target.version} (${phpPlatform}) ===`);

  if (clean && (await exists(projectDir))) await fs.rm(projectDir, { recursive: true, force: true });

  if (!(await exists(projectDir))) {
    console.log(`Creating ${composerProject} in ${projectDir}`);
    await run("composer", ["create-project", composerProject, projectDir, "--no-interaction", "--prefer-dist", "--no-install", "--no-scripts"]);
  } else {
    console.log(`Reusing existing project at ${projectDir} (use --clean to rebuild)`);
  }

  console.log(`Configuring composer platform.php=${phpPlatform}...`);
  await run("composer", ["config", "platform.php", phpPlatform, "--no-interaction"], { cwd: projectDir });

  console.log("Installing vendor/ (no-dev, optimized) ...");
  // Ensure we resolve deps for the pinned platform instead of reusing an incompatible lockfile.
  const lockPath = path.join(projectDir, "composer.lock");
  if (await exists(lockPath)) await fs.rm(lockPath, { force: true });
  await run("composer", ["install", "--no-dev", "--optimize-autoloader", "--no-interaction"], { cwd: projectDir });

  // Unset platform.php from composer.json so playground projects dynamically adopt the runtime PHP version
  await run("composer", ["config", "--unset", "platform.php", "--no-interaction"], { cwd: projectDir });

  await ensureEnvFiles(projectDir);
  await installAdminerTools(projectDir);

  const manifest = {
    template: "laravel",
    composerProject,
    phpPlatform,
    builtAt: new Date().toISOString()
  };
  await fs.writeFile(path.join(projectDir, "rootfs.manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  await zipProject({ projectDir, outZip });
}

async function main() {
  const clean = argFlag("--clean");
  const only12 = argFlag("--v12") || argFlag("--12");
  const only13 = argFlag("--v13") || argFlag("--13");

  await fs.mkdir(BUILD_DIR, { recursive: true });

  const targets = [
    {
      version: "12",
      dirName: "project-laravel",
      composerProject: "laravel/laravel:^12.0",
      phpPlatform: "8.3.0",
      outZip: path.join(ROOT, "apps", "playground", "public", "rootfs.zip")
    },
    {
      version: "13",
      dirName: "project-laravel-13",
      composerProject: "laravel/laravel:^13.0",
      phpPlatform: "8.4.0",
      outZip: path.join(ROOT, "apps", "playground", "public", "rootfs-13.x.zip")
    }
  ].filter((t) => {
    if (only12) return t.version === "12";
    if (only13) return t.version === "13";
    return true;
  });

  for (const target of targets) {
    await buildTarget(target, { clean });
  }

  console.log("\nDone.");
  console.log("Next: start the playground and refresh the page.");
  console.log("Tip: use Import to bring in a ZIP if you want a different project skeleton.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
