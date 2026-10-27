import { unzipSync, zipSync } from "fflate";

const maxArchiveBytes = 64 * 1024 * 1024;
const maxSourceBytes = 128 * 1024 * 1024;
const maxArtifactBytes = 8 * 1024 * 1024;

function isBuildSource(path: string): boolean {
  if (path.split("/").some(part => part.startsWith("."))) return false;
  if (path === "package.json" || path === "package-lock.json" || path === "npm-shrinkwrap.json") return true;
  if (/^(vite|tailwind|postcss|tsconfig|jsconfig)\.config\.(?:js|cjs|mjs|ts|json)$/.test(path)) return true;
  if (/^(?:tsconfig|jsconfig)(?:\.[\w-]+)?\.json$/.test(path)) return true;
  if (/^(?:resources|public)\//.test(path) && !path.startsWith("public/build/") && !path.startsWith("public/__tools__/")) return true;
  return false;
}

export function createBrowserBuildArchive(workspaceZip: ArrayBuffer): Uint8Array {
  if (workspaceZip.byteLength > maxSourceBytes) throw new Error("Workspace export is too large for the experimental browser builder.");
  const files = unzipSync(new Uint8Array(workspaceZip), { filter: entry => isBuildSource(entry.name) });
  if (!files["package.json"]) throw new Error("No root package.json was found in the workspace.");
  if (Object.keys(files).length > 5000) throw new Error("Too many frontend source files for the browser builder.");
  const sourceBytes = Object.values(files).reduce((total, file) => total + file.byteLength, 0);
  if (sourceBytes > maxSourceBytes) throw new Error("Frontend sources exceed the 128 MiB browser build limit.");
  const archive = zipSync(files, { level: 6 });
  if (archive.byteLength > maxArchiveBytes) throw new Error("Frontend archive exceeds the 64 MiB browser build limit.");
  return archive;
}

export function createBrowserArtifactArchive(value: unknown): Uint8Array {
  if (!value || typeof value !== "object" || !Array.isArray((value as { files?: unknown }).files)) throw new Error("Invalid browser build result.");
  const entries = (value as { files: unknown[] }).files;
  if (entries.length < 2 || entries.length > 100) throw new Error("Invalid number of browser build files.");
  const files: Record<string, Uint8Array> = {};
  let totalBytes = 0;
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") throw new Error("Invalid browser build file.");
    const { path, bytes } = entry as { path?: unknown; bytes?: unknown };
    if (typeof path !== "string" || !/^[\w./-]+$/.test(path) || path.startsWith("/") || path.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Unsafe browser build path.");
    if (!(bytes instanceof Uint8Array) || files[`public/build/${path}`]) throw new Error("Invalid or duplicate browser build file.");
    totalBytes += bytes.byteLength;
    if (totalBytes > maxArtifactBytes) throw new Error("Browser build output exceeds 8 MiB.");
    files[`public/build/${path}`] = bytes;
  }
  const manifestBytes = files["public/build/manifest.json"];
  if (!manifestBytes) throw new Error("Browser build has no Vite manifest.");
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  for (const [entry, extension] of [["resources/css/app.css", ".css"], ["resources/js/app.js", ".js"]]) {
    const output = manifest?.[entry]?.file;
    if (typeof output !== "string" || !output.endsWith(extension) || !files[`public/build/${output}`]) throw new Error(`Browser build is missing ${entry}.`);
  }
  return zipSync(files, { level: 6 });
}
