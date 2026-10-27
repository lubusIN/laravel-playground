export type RemoteToolingConfig = {
  url: string;
  token: string;
  allowPreviewOutbound: boolean;
};

export type ToolingCacheStats = {
  enabled: boolean;
  bytes: number;
  maxBytes: number;
  ttlMs: number;
  active: boolean;
};
