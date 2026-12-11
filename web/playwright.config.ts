import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:5173",
    headless: true,
    viewport: { width: 1366, height: 900 },
    trace: "retain-on-failure",
  },
  // Prefer `web/.env.test` (dedicated test Supabase project). Vite still falls
  // back to `.env` if it is missing; always run supabase/cleanup-e2e.sql after.
  webServer: {
    command: "npm run dev -- --mode test",
    url: "http://127.0.0.1:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
