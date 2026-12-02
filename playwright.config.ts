import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  timeout: 60000,
  use: {
    baseURL: process.env.TEST_BASE_URL || "http://127.0.0.1:4173",
    browserName: "firefox",
    headless: true,
    launchOptions: process.env.FIREFOX_EXECUTABLE
      ? { executablePath: process.env.FIREFOX_EXECUTABLE }
      : {},
  },
  reporter: "list",
});
