import { defineConfig, devices } from "@playwright/test";
import { E2E_PORT } from "./tests/e2e/constants";

// Runs the production build against an isolated database. See tests/e2e/serve.ts.
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "*.spec.ts",
  // Fills the database with thousands of records, so it runs alone: npm run test:perf
  testIgnore: process.env.E2E_PERF ? undefined : "performance.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  // A JSON copy feeds Settings > System verification. See scripts/verify.
  reporter: [["list"], ...(process.env.E2E_REPORT ? [["json", { outputFile: process.env.E2E_REPORT }] as const] : [])],
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
    // Use an already installed browser instead of the one Playwright downloads.
    ...(process.env.CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.CHROMIUM_PATH } } : {}),
  },
  webServer: {
    command: "npx tsx tests/e2e/serve.ts",
    url: `http://localhost:${E2E_PORT}/api/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    stdout: "pipe",
  },
});
