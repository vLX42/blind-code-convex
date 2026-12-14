import { defineConfig } from "@playwright/test";

// End-to-end checks against the local dev server (pnpm dev: Next + Convex).
// Run with: pnpm test:e2e. Needs CHRISTMAS_LEVELS_JSON in .env.local.
export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    // Uses the installed Google Chrome; set PW_CHANNEL="" to use Playwright's own.
    channel: process.env.PW_CHANNEL ?? "chrome",
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: "pnpm dev",
    url: "http://localhost:3000",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
