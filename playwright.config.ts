import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 45_000,
  fullyParallel: false,
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:3317", trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: {
    command: "npm run dev -- -p 3317",
    url: "http://127.0.0.1:3317/api/health",
    timeout: 120_000,
    reuseExistingServer: false,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 1440, height: 900 } } },
    { name: "desktop-compact", use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { ...devices["Pixel 5"], channel: "chrome", viewport: { width: 390, height: 844 } } },
    { name: "mobile-compact", use: { ...devices["Pixel 5"], channel: "chrome", viewport: { width: 360, height: 800 } } },
  ],
});
