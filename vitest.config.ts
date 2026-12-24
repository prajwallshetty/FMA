import path from "node:path";
import { defineConfig } from "vitest/config";
import { TEST_DATABASE_URL } from "./tests/constants";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "server-only": path.resolve(__dirname, "tests/stubs/empty.ts"),
    },
  },
  test: {
    include: ["tests/{unit,integration}/**/*.test.ts"],
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? TEST_DATABASE_URL,
      APP_SECRET: "test-secret-test-secret-test-secret",
      // Runs that go in parallel each need their own sandbox, or they read each other's mail.
      SANDBOX_DIR: process.env.SANDBOX_DIR ?? ".data/test-sandbox",
      APP_URL: "http://localhost:3000",
    },
    globalSetup: ["tests/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
