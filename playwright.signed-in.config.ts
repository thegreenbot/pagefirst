import { defineConfig, devices } from "@playwright/test";

/**
 * Signed-in editor/dashboard checks (#343). The fixture in tests/e2e-signed-in/harness.ts starts the built app
 * with Postgres and fake Google, so there is no webServer here. Run `npm run build` first.
 */
export default defineConfig({
  testDir: "tests/e2e-signed-in",
  timeout: 45_000,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "playwright-report-signed-in" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {},
      },
    },
  ],
});
