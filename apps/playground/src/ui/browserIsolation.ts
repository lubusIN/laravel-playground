export function browserIsolationMessage(options: {
  secureContext: boolean;
  sharedArrayBuffer: boolean;
  openerPolicy: string | null;
  embedderPolicy: string | null;
}): string {
  if (!options.secureContext) return "Browser builds require HTTPS or localhost. This page is not a secure context.";
  if (options.openerPolicy?.trim().toLowerCase() !== "same-origin") {
    return "The Playground HTML response is missing Cross-Origin-Opener-Policy: same-origin. Configure the host and reload this tab.";
  }
  const embedderPolicy = options.embedderPolicy?.trim().toLowerCase();
  if (embedderPolicy !== "require-corp" && embedderPolicy !== "credentialless") {
    return "The Playground HTML response is missing Cross-Origin-Embedder-Policy: require-corp. Configure the host and reload this tab.";
  }
  if (!options.sharedArrayBuffer) {
    return "Isolation headers are present, but SharedArrayBuffer is unavailable. Check browser support and the cross-origin-isolated Permissions-Policy, then reload.";
  }
  return "Isolation headers are present, but this tab was loaded without isolation. Hard reload the Playground; if it persists, check the cross-origin-isolated Permissions-Policy and browser support.";
}
