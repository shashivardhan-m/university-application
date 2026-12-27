import { defineConfig, devices } from "@playwright/test";

const fakePort = Number(process.env.E2E_FAKE_SUPABASE_PORT ?? "54321");
const appPort = Number(process.env.E2E_APP_PORT ?? "4173");

const fakeUrl = `http://127.0.0.1:${fakePort}`;
const appUrl = `http://localhost:${appPort}`;

// Public test-only publishable key defined by test-support/fakeSupabaseServer.ts.
// It is not a real Supabase key and the fake server is never deployed.
const FAKE_PUBLISHABLE_KEY = "sb_publishable_fake_test_key_0000000000000000";

/**
 * End-to-end tests run against a production build (`vite build` + `vite preview`)
 * wired to the in-memory fake Supabase server. No real Supabase project, account
 * or production data is ever touched.
 */
export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  use: {
    baseURL: appUrl,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: [
    {
      command: "node --experimental-strip-types test-support/e2eServer.ts",
      url: `${fakeUrl}/__test__/state`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: { E2E_FAKE_SUPABASE_PORT: String(fakePort) },
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      command: `npm run build && npx vite preview --config vite.config.ts --port ${appPort} --strictPort`,
      url: appUrl,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        VITE_SUPABASE_URL: fakeUrl,
        VITE_SUPABASE_PUBLISHABLE_KEY: FAKE_PUBLISHABLE_KEY,
        VITE_ENABLE_GOOGLE_AUTH: "false",
      },
    },
  ],
});
