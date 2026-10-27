import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./test-e2e",
  webServer: {
    command: "corepack pnpm dev --port 5173",
    port: 5173,
    reuseExistingServer: true
  },
  use: {
    baseURL: "http://localhost:5173",
    channel: process.env.CI ? undefined : "chrome"
  }
});
