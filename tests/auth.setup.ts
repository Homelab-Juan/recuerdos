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

// Manual OAuth must fit inside the test timeout; the default 30s is far too
// short for a human to finish the provider login.
setup.setTimeout(11 * 60 * 1000);

/**
 * The app's `secureStorage` prefixes every key with `recuerdos.` and
 * `useNamespacedStorage` in Convex Auth appends the (escaped) deployment
 * namespace as a suffix, so the session token lands at
 * `recuerdos.__convexAuthJWT_<escapedNamespace>` — never a bare
 * `recuerdos.__convexAuthJWT`. Match on the infix, not a suffix.
 */
const jwtKeyInfix = '__convexAuthJWT';

/** True once the app has persisted a non-empty Convex Auth JWT in localStorage. */
async function hasPersistedJwt(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate((infix) => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.includes(infix) && (localStorage.getItem(key) ?? '').length > 0) return true;
    }
    return false;
  }, jwtKeyInfix);
}

setup('authenticate', async ({ page }) => {
  if (fs.existsSync(authFile)) {
    await page.goto('/');
    await page.waitForLoadState('networkidle').catch(() => undefined);
    // A session is only reusable if the app stayed in the app AND the token
    // really persisted. URL-only checks passed on the pre-callback redirect
    // and saved a sessionless state (OAuth verifier, no JWT).
    if (!page.url().includes('/auth/signin') && (await hasPersistedJwt(page))) {
      // Re-save so any token the app refreshed during load is written back.
      fs.mkdirSync(path.dirname(authFile), { recursive: true });
      await page.context().storageState({ path: authFile });
      console.log('[auth] saved session is still valid, skipping manual login');
      return;
    }
    console.log('[auth] saved session expired or incomplete, manual login required');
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

  // The redirect back into the app happens before ConvexAuthProvider finishes
  // exchanging the OAuth code and writing the session token. Saving here
  // captured a token-less state; wait for the persisted JWT first.
  await page.waitForFunction(
    (infix) => {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.includes(infix) && (localStorage.getItem(key) ?? '').length > 0) return true;
      }
      return false;
    },
    jwtKeyInfix,
    { timeout: 60 * 1000 },
  );

  fs.mkdirSync(path.dirname(authFile), { recursive: true });
  await page.context().storageState({ path: authFile });
  console.log(`[auth] session saved to ${path.resolve(authFile)}`);
});
