/**
 * Stub for @php-wasm/web-8-5 to prevent bundling oversized 26.7 MiB WASM binaries
 * in production builds when the playground runtime exclusively targets PHP 8.3.
 */
export async function getPHPLoaderModule() {
  throw new Error("PHP 8.5 is not bundled in this build. Laravel Playground targets PHP 8.3.");
}

export async function getIntlExtensionPath() {
  throw new Error("PHP 8.5 intl is not bundled in this build.");
}

export async function jspi() {
  return false;
}
