import { test as setup } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * One-time (and re-usable) login for the Playwright suite.
 *
 * The app uses OAuth-only sign-in (GitHub/Google via Convex Auth), so the
 * login cannot be scripted with a username/password. Instead this setup
 * project asks you to log in once in the opened browser window and then
 * persists the session (cookies + localStorage) to playwright/.auth/.
 * That folder is gitignored and is the suite's own data — your personal
 * Chrome profile is never touched.
 *
 * Usage:
 *   npm run test:e2e:setup   # headed: log in manually, state is saved
 *   npm run test:e2e          # runs setup first, reuses the saved session
 *
 * On later runs the saved session is validated first: if the app loads
 * without bouncing to /auth/signin, the manual step is skipped. Delete
 * playwright/.auth/user.json (or run the setup script) to log in again.
 */
const authFile = 'playwright/.auth/user.json';

setup('authenticate', async ({ page }) => {
  if (fs.existsSync(authFile)) {
    await page.goto('/');
    await page.waitForLoadState('networkidle').catch(() => undefined);
    if (!page.url().includes('/auth/signin')) {
      console.log('[auth] saved session is still valid, skipping manual login');
      return;
    }
    console.log('[auth] saved session expired, manual login required');
  }

  await page.goto('/auth/signin');
  console.log('[auth] Log in with GitHub/Google in the opened browser window...');

  // The OAuth flow first leaves the app (provider, e.g. github.com) and then
  // comes back. Only the return to the app counts as logged in — waiting for
  // merely "away from /auth/signin" would save a useless session at the
  // provider page and close the window in your face. After Convex verifies
  // the callback, PublicOnlyRoute redirects into the app, so any in-app page
  // outside /auth/* means success.
  const appOrigin = new URL(page.url()).origin;
  await page.waitForURL(
    (url) => url.origin === appOrigin && !url.pathname.startsWith('/auth'),
    { timeout: 10 * 60 * 1000 },
  );

  fs.mkdirSync(path.dirname(authFile), { recursive: true });
  await page.context().storageState({ path: authFile });
  console.log(`[auth] session saved to ${path.resolve(authFile)}`);
});
