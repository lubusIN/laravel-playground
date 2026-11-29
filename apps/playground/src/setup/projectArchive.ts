import { unzipSync } from "fflate";

export const MAX_PROJECT_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 256 * 1024 * 1024;
const MAX_PROJECT_ARCHIVE_ENTRIES = 25_000;

export function unpackProjectArchive(bytes: Uint8Array) {
  if (bytes.byteLength > MAX_PROJECT_ARCHIVE_BYTES) {
    throw new Error("Project ZIP exceeds the 64 MiB download limit.");
  }

  let entryCount = 0;
  let expandedBytes = 0;
  return unzipSync(bytes, {
    filter: ({ name, size, originalSize }) => {
      entryCount++;
      expandedBytes += Math.max(size, originalSize);
      if (entryCount > MAX_PROJECT_ARCHIVE_ENTRIES || expandedBytes > MAX_EXPANDED_BYTES) {
        throw new Error("Project ZIP exceeds the 25,000-entry or 256 MiB expanded size limit.");
      }
      const parts = name.replace(/\\/g, "/").split("/");
      if (!parts[0] || parts.includes("..")) {
        throw new Error("Project ZIP contains a path outside the workspace.");
      }
      return true;
    },
  });
}
