import { defineConfig, devices } from "@playwright/test";

/** Dedicated port so mock e2e does not collide with a local `npm run dev:mock` (3847) or sample-mode smoke (3848). */
const PORT = Number(process.env.PF_E2E_MOCK_PORT || 3850);

/**
 * Editor UI checks against `npm run dev:mock` (#269): no Google credentials,
 * implicit sign-in, seed library. Sample-mode smoke stays in playwright.config.ts.
 */
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: /(?:dev-mock|sandbox)\.spec\.ts/,
  metadata: { sandboxSignedIn: true },
  timeout: 45_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "playwright-report-mock" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH
          ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
          : {},
      },
    },
  ],
  webServer: {
    command: "npm run dev:mock",
    url: `http://127.0.0.1:${PORT}/api/pages`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      PORT: String(PORT),
      PAGEFIRST_DEV_MOCK: "1",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
});
