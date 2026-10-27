import type { RemoteToolingConfig } from "./types";

const STORAGE_KEY = "lp_remote_tooling";

const DEFAULT_CONFIG: RemoteToolingConfig = {
  url: "http://127.0.0.1:8080",
  token: "",
  allowPreviewOutbound: false
};

export function loadRemoteToolingConfig(): RemoteToolingConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<RemoteToolingConfig> | null;
    const url = typeof parsed?.url === "string" && parsed.url ? parsed.url : DEFAULT_CONFIG.url;
    const allowPreviewOutbound = typeof parsed?.allowPreviewOutbound === "boolean" ? parsed.allowPreviewOutbound : false;
    return { url, token: "", allowPreviewOutbound };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function saveRemoteToolingConfig(config: RemoteToolingConfig): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ url: config.url, allowPreviewOutbound: config.allowPreviewOutbound })
    );
  } catch {
    // ignore
  }
}
