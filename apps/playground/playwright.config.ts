import { defineConfig } from "@playwright/test";

const baseURL = process.env.PLAYGROUND_E2E_BASE_URL?.trim() || undefined;

export default defineConfig({
  testDir: "./test-e2e",
  webServer: baseURL ? undefined : {
    command: "corepack pnpm dev --port 5173",
    port: 5173,
    reuseExistingServer: true
  },
  use: {
    baseURL: baseURL ?? "http://localhost:5173",
    channel: process.env.CI ? undefined : "chrome"
  }
});
