import { unzipSync } from "fflate";
import { mkdir, writeFile } from "@php-wasm/web";
import type { PHP } from "@php-wasm/universal";

export type RootfsSample = {
  files: Record<string, string>;
};

export async function installRootfsZip(php: PHP, zipBytes: Uint8Array): Promise<void> {
  const unzipped = unzipSync(zipBytes);
  const entries = Object.entries(unzipped);
  for (const [path, data] of entries) {
    if (path.endsWith("/")) continue;
    const fullPath = `/workspace/${path.replace(/^\/+/, "")}`;
    const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
    if (dir) await mkdir(php, dir, { recursive: true });
    await writeFile(php, fullPath, data);
  }
}

export async function installRootfsSample(php: PHP, sample: RootfsSample): Promise<void> {
  for (const [path, text] of Object.entries(sample.files)) {
    const fullPath = `/workspace/${path.replace(/^\/+/, "")}`;
    const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
    if (dir) await mkdir(php, dir, { recursive: true });
    await writeFile(php, fullPath, new TextEncoder().encode(text));
  }
}

