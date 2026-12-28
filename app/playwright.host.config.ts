import { defineConfig, devices } from "@playwright/test";

/**
 * The built interface in a real browser, served by a host that runs on Node.js
 * alone. Needs `npm run build:renderer` first; the test builds and starts the
 * host itself.
 */
export default defineConfig({
  testDir: "./e2e/host",
  forbidOnly: !!process.env.CI,
  reporter: "list",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  outputDir: ".omo/evidence/playwright-host-results",
  use: { ...devices["Desktop Chrome"], trace: "retain-on-failure", screenshot: "only-on-failure", actionTimeout: 15_000 },
});
