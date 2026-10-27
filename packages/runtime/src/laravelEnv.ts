export function generateAppKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  // btoa is available in worker contexts
  return `base64:${btoa(binary)}`;
}

export function buildDefaultEnv(origin: string): string {
  const appUrl = `${origin}/preview`;
  return [
    "APP_NAME=Laravel",
    "APP_ENV=local",
    "APP_DEBUG=true",
    `APP_URL=${appUrl}`,
    `APP_KEY=${generateAppKey()}`,
    "",
    "LOG_CHANNEL=stack",
    "",
    "DB_CONNECTION=sqlite",
    "DB_DATABASE=/workspace/database/database.sqlite",
    "",
    "CACHE_STORE=file",
    "SESSION_DRIVER=file",
    "QUEUE_CONNECTION=sync",
    ""
  ].join("\n");
}

