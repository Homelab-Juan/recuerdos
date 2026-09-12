import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';

const authFile = 'playwright/.auth/user.json';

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
      // Load the saved session so the reuse check can actually see the
      // persisted JWT. Without this the setup context is always fresh and
      // demands a (headless, invisible) manual login on every run.
      use: fs.existsSync(authFile) ? { storageState: authFile } : {},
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
