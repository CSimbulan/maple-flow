import { defineConfig, devices } from "@playwright/test";

// E2E_PORT picks another port when 3100 is taken (say, by another project's dev server).
const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  // On CI: fail if a test.only was left in, and keep an HTML report to download when a test fails.
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  // The dev server compiles each page the first time it's opened, which is slow on GitHub's
  // machines, so give each wait for a page or element longer there.
  expect: { timeout: process.env.CI ? 20_000 : 5_000 },
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Starts Next.js against a throwaway in-memory MongoDB with dev login enabled. Live updates use
  // the built-in stand-in; E2E_ABLY=1 sends them through the real Ably (ABLY_API_KEY in .env.local).
  webServer: {
    command: process.env.E2E_ABLY ? "npm run dev:memory -- --ably" : "npm run dev:memory",
    env: { PORT: String(PORT) },
    url: `http://localhost:${PORT}/signin`,
    timeout: 180_000,
    reuseExistingServer: false,
  },
});
