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

/**
 * `useAuthState` writes this key (via `localSessionStore.writeVerifiedSession`)
 * only after Convex has verified the current session, so a *new* generation
 * here is the app's own "authenticated" signal — stronger than the mere
 * presence of a JWT, which can be stale.
 */
const localSessionScopeKey = 'recuerdos.local-session-scope';

type ReuseOutcome = 'valid' | 'signed_out';

/** Reads the sessionGeneration persisted in the saved state, if any. */
function readPersistedScopeGeneration(): string | null {
  try {
    const state = JSON.parse(fs.readFileSync(authFile, 'utf8')) as {
      origins?: { localStorage?: { name: string; value: string }[] }[];
    };
    for (const origin of state.origins ?? []) {
      for (const item of origin.localStorage ?? []) {
        if (item.name !== localSessionScopeKey) continue;
        const parsed = JSON.parse(item.value) as { sessionGeneration?: unknown };
        return typeof parsed.sessionGeneration === 'string' ? parsed.sessionGeneration : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Waits for the app's auth routing to settle into a deterministic outcome
 * instead of trusting a fixed-timing network-idle check (which fired before
 * the redirect and accepted an invalid JWT):
 *   - 'signed_out' → the app navigated to /auth/signin, so the JWT is stale;
 *   - 'valid'      → the JWT is present AND the app verified it, writing a
 *                    fresh local-session-scope generation.
 * A timeout is treated as 'signed_out' so an unverified session is never reused.
 */
async function waitForAuthOutcome(
  page: import('@playwright/test').Page,
  priorGeneration: string | null,
): Promise<ReuseOutcome> {
  try {
    const handle = await page.waitForFunction(
      ({ infix, scopeKey, priorGeneration }) => {
        if (location.pathname.startsWith('/auth')) return 'signed_out';
        let hasJwt = false;
        let generation: unknown = null;
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key) continue;
          if (key.includes(infix) && (localStorage.getItem(key) ?? '').length > 0) hasJwt = true;
          if (key === scopeKey) {
            try {
              generation = (
                JSON.parse(localStorage.getItem(key) ?? 'null') as
                  | { sessionGeneration?: unknown }
                  | null
              )?.sessionGeneration ?? null;
            } catch {
              generation = null;
            }
          }
        }
        if (hasJwt && typeof generation === 'string' && generation !== priorGeneration) {
          return 'valid';
        }
        return false;
      },
      { infix: jwtKeyInfix, scopeKey: localSessionScopeKey, priorGeneration },
      { timeout: 60 * 1000 },
    );
    return (await handle.jsonValue()) as ReuseOutcome;
  } catch {
    return 'signed_out';
  }
}

/**
 * Dev-build programmatic login via the dev-only test account button on
 * /auth/signin (testID `dev-test-sign-in-button`, rendered only when the
 * app runs with __DEV__). Uses the real Convex Auth Password flow, so the
 * saved session is a genuine verified JWT and the guarded routes run
 * exactly as for an OAuth user. Returns true on success (state saved),
 * false when the button is absent (e.g. production build) or login failed.
 *
 * Keep the testID literal in sync with DEV_TEST_LOGIN_TEST_ID in
 * lib/auth/devTestLogin.ts (importing that module here would pull
 * react-native into the Node Playwright process).
 */
async function tryDevTestLogin(
  page: import('@playwright/test').Page,
): Promise<boolean> {
  await page.goto('/auth/signin');
  const button = page.getByTestId('dev-test-sign-in-button');
  try {
    await button.waitFor({ timeout: 15 * 1000 });
  } catch {
    console.log('[auth] no dev test login button — not a dev build');
    return false;
  }
  // Force-click: Expo's dev error-overlay root can win hit-testing in some
  // dev bundles even while empty. Presence was already gated by waitFor
  // above, so bypassing the hit-target check here is safe.
  await button.click({ force: true, timeout: 15 * 1000 });
  // First wait for the redirect into the app: the shared
  // `waitForAuthOutcome` helper reports 'signed_out' while still on /auth/*,
  // so it may only run once the login has navigated away (same ordering as
  // the manual OAuth flow below).
  try {
    const appOrigin = new URL(page.url()).origin;
    await page.waitForURL(
      (url) => url.origin === appOrigin && !url.pathname.startsWith('/auth'),
      { timeout: 60 * 1000 },
    );
  } catch {
    console.log('[auth] dev test login did not leave /auth, falling back to manual login');
    return false;
  }
  // Same bar as session reuse: JWT present AND the app verified it (fresh
  // local-session-scope generation), never a fixed sleep.
  const outcome = await waitForAuthOutcome(page, readPersistedScopeGeneration());
  if (outcome !== 'valid') {
    console.log('[auth] dev test login did not verify, falling back to manual login');
    return false;
  }
  fs.mkdirSync(path.dirname(authFile), { recursive: true });
  await page.context().storageState({ path: authFile });
  console.log('[auth] dev test login verified by the app, session saved');
  return true;
}

setup('authenticate', async ({ page }) => {
  if (fs.existsSync(authFile)) {
    const priorGeneration = readPersistedScopeGeneration();
    await page.goto('/');
    const outcome = await waitForAuthOutcome(page, priorGeneration);
    if (outcome === 'valid') {
      // Re-save so any token the app refreshed during load is written back.
      fs.mkdirSync(path.dirname(authFile), { recursive: true });
      await page.context().storageState({ path: authFile });
      console.log('[auth] saved session verified by the app, skipping manual login');
      return;
    }
    console.log('[auth] saved session expired or incomplete, manual login required');
  }

  // Dev builds offer a programmatic login (fixed test account, real JWT)
  // that needs no human OAuth step. Production builds have no such button
  // and fall through to the manual flow below.
  if (await tryDevTestLogin(page)) {
    return;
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
