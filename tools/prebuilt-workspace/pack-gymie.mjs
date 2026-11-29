import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { unzipSync, zipSync } from "../../apps/playground/node_modules/fflate/esm/index.mjs";

const [capture, output] = process.argv.slice(2);
if (!capture || !output) throw new Error("Usage: pack-gymie.mjs CAPTURE_DIR OUTPUT_DIR");
await mkdir(output, { recursive: true });
const workingDb = join(output, "sanitizing.sqlite");
await copyFile(join(capture, "demo-input.sqlite"), workingDb, 1);
const sqlite = (sql) => execFileSync("sqlite3", [workingDb, sql], { encoding: "utf8" }).trim();
if (sqlite("SELECT COUNT(*) FROM users WHERE email='test@example.com'") !== "1") {
  throw new Error("Gymie demo user is missing.");
}
const demoCleanup = await readFile(new URL("./examples/gymie/_playground/sanitize.sql", import.meta.url), "utf8");
sqlite(`
  PRAGMA secure_delete=ON;
  BEGIN;
  DELETE FROM sessions;
  DELETE FROM personal_access_tokens;
  DELETE FROM password_reset_tokens;
  UPDATE users SET remember_token=NULL;
  DELETE FROM jobs;
  DELETE FROM failed_jobs;
  DELETE FROM job_batches;
  DELETE FROM cache;
  DELETE FROM cache_locks;
  DELETE FROM notifications;
  ${demoCleanup}
  COMMIT;
  VACUUM;
  PRAGMA journal_mode=DELETE;
`);
if (sqlite("PRAGMA integrity_check; PRAGMA foreign_key_check") !== "ok") throw new Error("Demo database failed integrity checks.");

const files = unzipSync(await readFile(join(capture, "export.zip")), { filter: ({ name }) =>
  !/^\.env$|(^|\/)auth\.json$|^storage\/(logs|framework\/(sessions|views|cache|testing))\/(?!\.gitignore$)/i.test(name)
});
const format = {
  version: 1,
  repository: "lubusIN/gymie",
  commit: "41901d0aa47dc9fb66558a131e612ff86b0ce177",
  php: "8.4",
  extensions: ["intl", "pdo_sqlite"],
  prepared: { database: true, frontend: true },
};
files["database/database.sqlite"] = new Uint8Array(await readFile(workingDb));
files["_playground/prebuilt.json"] = new TextEncoder().encode(JSON.stringify(format));
const bytes = zipSync(files, { level: 6 });
const manifest = {
  ...format, archive: {
    url: "./workspace.zip",
    bytes: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  },
};
await writeFile(join(output, "workspace.zip"), bytes, { flag: "wx" });
await writeFile(join(output, "workspace.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ ...manifest, files: Object.keys(files).length, expandedBytes: Object.values(files).reduce((sum, f) => sum + f.length, 0) }, null, 2));
