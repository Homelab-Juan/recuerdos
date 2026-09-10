import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:8081',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'setup',
      testMatch: /.*\.setup\.ts/,
    },
    {
      name: 'chromium',
      testMatch: /.*\.spec\.ts/,
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        // Use the installed Google Chrome (/usr/bin/google-chrome-stable)
        // instead of the bundled Chromium build. Playwright still creates
        // a fresh, isolated browser profile per test run, so personal
        // Chrome data is never touched.
        channel: 'chrome',
        // Logged-in session persisted by the setup project into the
        // suite's own (gitignored) data folder.
        storageState: 'playwright/.auth/user.json',
      },
    },
  ],
  webServer: {
    command: 'npx expo start --web --port 8081',
    url: 'http://localhost:8081',
    reuseExistingServer: !process.env.CI,
    timeout: 180 * 1000,
  },
});
