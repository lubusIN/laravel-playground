/**
 * Stub for @php-wasm/web-8-4 to prevent bundling oversized 25.5 MiB WASM binaries
 * in production builds when the playground runtime exclusively targets PHP 8.3.
 */
export async function getPHPLoaderModule() {
  throw new Error("PHP 8.4 is not bundled in this build. Laravel Playground targets PHP 8.3.");
}

export async function getIntlExtensionPath() {
  throw new Error("PHP 8.4 intl is not bundled in this build.");
}

export async function jspi() {
  return false;
}
