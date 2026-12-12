import { defineConfig } from '@playwright/test';

// Playwright e2e for the slice-2 PoC. Runs against the Go binary serving the
// production web build (single origin) — see e2e/run-e2e.sh. Uses the
// system-installed Google Chrome channel when available.
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  workers: 1,
  use: {
    baseURL: process.env.POC_BASE_URL ?? 'http://127.0.0.1:18080',
    // Default: system Google Chrome. CI sets PW_CHANNEL='' for the
    // Playwright-bundled Chromium it installs instead.
    channel: process.env.PW_CHANNEL === '' ? undefined : 'chrome',
    launchOptions: { args: ['--no-sandbox'] },
  },
});
