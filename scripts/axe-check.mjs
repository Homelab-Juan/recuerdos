// Reusable axe-core accessibility check for the guarded web routes.
//
// Turns the previous ad-hoc Playwright-MCP pattern (inject axe-core, run the
// WCAG 2.1 A/AA tags, print violations) into one committed, repeatable script.
//
// Usage:
//   node scripts/axe-check.mjs <route> [theme] [options]
//
//   <route>   App path to audit, e.g. /finance or /finance/budget
//   [theme]   modern (default) | modern-dark | cupcake (back-compat, not gated)
//
// Options:
//   --theme <name>   Same as the positional theme.
//   --settle <ms>    DOM-stability ceiling in ms (default 15000). The audit
//                    waits for a real signal (DOM quiescence + rendered
//                    content) and returns early; this value only caps the wait.
//   --headed         Run a visible browser (debugging).
//   --keep-server    Do not stop a dev server this script started.
//   --json           Emit the raw result as JSON instead of the text report.
//
// WCAG 2.1 A + AA (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`) is enforced.
// Exit codes: 0 = zero violations, 1 = violations found, 2 = setup/run error.
//
// Auth: validates the saved Playwright storage state
// (playwright/.auth/user.json) against the app's own verified-session signal
// (fresh local-session-scope generation + JWT, no fixed sleep — same shape as
// tests/auth.setup.ts waitForAuthOutcome). When the saved session is stale,
// dev builds log in programmatically via the dev-only test account button
// (same shape as tryDevTestLogin in tests/auth.setup.ts: real Convex Auth
// Password flow, genuine verified JWT); production builds have no such button
// and fall back to the saved state with a clear warning — never a fake
// session. The refreshed/rotated session is written back after each run, so a
// long batch does not hit the ~1h JWT TTL wall.
//
// Server: reuses an already-running Expo web server on :8081, otherwise starts
// one and stops it again on exit (per AGENTS.md: reuse over restart).
//
// Gated routes (AGENTS.md rule 7 — the a11y floor, WCAG 2.1 A/AA, zero
// violations, every theme). A new route is not done until its name is here and
// this script reports PASS for it:
//   /, /finance, /workouts, /health, /settings/user, /settings/ai,
//   /finance/budget, /finance/recurrentes
// Each is audited per-invocation, not as a batch:
//   node scripts/axe-check.mjs /settings/ai

import { AxeBuilder } from '@axe-core/playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';

const BASE_URL = process.env.AXE_BASE_URL ?? 'http://localhost:8081';
const AUTH_FILE = process.env.AXE_AUTH_FILE ?? 'playwright/.auth/user.json';
const THEME_KEY = 'recuerdos.ui.theme.name';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
// 'cupcake' stays accepted for back-compat (stored users) but is not part of
// any gate (auth Q4: reference-only, never axe-gated).
const THEMES = new Set(['cupcake', 'modern', 'modern-dark']);
const SERVER_TIMEOUT_MS = 180 * 1000;
// How long the DOM must sit without mutations before it counts as settled.
// Long enough to span chunked local-first paints, short enough to keep the
// audit fast once the page is truly idle.
const DOM_QUIET_MS = 1200;
// Minimum rendered text before the page counts as settled. This is only a
// backstop against auditing a pre-hydration empty document: the activity
// signal above is the real readiness gate, so the bound must stay below what
// a legitimately small (empty-state) page renders — the dev test account, for
// example, renders /finance with ~40 characters of real content.
const DOM_MIN_TEXT_LENGTH = 20;

/**
 * The app's `secureStorage` prefixes every key with `recuerdos.` and
 * `useNamespacedStorage` in Convex Auth appends the (escaped) deployment
 * namespace as a suffix, so the session token lands at
 * `recuerdos.__convexAuthJWT_<escapedNamespace>` — never a bare
 * `recuerdos.__convexAuthJWT`. Match on the infix, not a suffix.
 */
const JWT_KEY_INFIX = '__convexAuthJWT';

/**
 * `useAuthState` writes this key (via `localSessionStore.writeVerifiedSession`)
 * only after Convex has verified the current session, so a *new* generation
 * here is the app's own "authenticated" signal — stronger than the mere
 * presence of a JWT, which can be stale.
 */
const LOCAL_SESSION_SCOPE_KEY = 'recuerdos.local-session-scope';

/**
 * TestID of the dev-only sign-in button on /auth/signin (rendered only in
 * dev builds). Keep the literal in sync with DEV_TEST_LOGIN_TEST_ID in
 * lib/auth/devTestLogin.ts (importing that module here would pull
 * react-native into this plain-Node script).
 */
const DEV_TEST_BUTTON_TEST_ID = 'dev-test-sign-in-button';

function usage(message) {
  if (message) console.error(`[axe] ${message}\n`);
  console.error(
    'Usage: node scripts/axe-check.mjs <route> [theme] [--theme <name>] [--settle <ms>] [--headed] [--keep-server] [--json]',
  );
}

function parseArgs(argv) {
  const options = { route: null, theme: 'modern', headed: false, keepServer: false, json: false, settle: 15000 };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--theme') {
      options.theme = argv[++i];
    } else if (arg === '--settle') {
      options.settle = Number(argv[++i]);
    } else if (arg === '--headed') {
      options.headed = true;
    } else if (arg === '--keep-server') {
      options.keepServer = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg.startsWith('--')) {
      usage(`Unknown option: ${arg}`);
      process.exit(2);
    } else {
      positional.push(arg);
    }
  }
  options.route = positional[0] ?? null;
  if (positional[1]) options.theme = positional[1];
  return options;
}

function isReachable(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: 'localhost', port }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
    socket.setTimeout(1000, () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isReachable(port)) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

/**
 * Reuses a running Expo web server, or starts one and returns a stopper.
 * Returns { started: boolean, stop: () => void }.
 */
async function ensureServer() {
  const port = Number(new URL(BASE_URL).port || 8081);
  if (await isReachable(port)) {
    return { started: false, stop: () => {} };
  }

  console.error(`[axe] starting Expo web on ${BASE_URL} ...`);
  const child = spawn('npx', ['expo', 'start', '--web', '--port', String(port)], {
    stdio: ['ignore', 'ignore', 'inherit'],
    detached: false,
  });
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  };
  if (!(await waitForServer(port, SERVER_TIMEOUT_MS))) {
    stop();
    throw new Error(`Expo web did not become reachable at ${BASE_URL} in time`);
  }
  return { started: true, stop };
}

/** Reads the sessionGeneration persisted in the saved state, if any. */
function readPersistedScopeGeneration() {
  try {
    const state = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    for (const origin of state.origins ?? []) {
      for (const item of origin.localStorage ?? []) {
        if (item.name !== LOCAL_SESSION_SCOPE_KEY) continue;
        const parsed = JSON.parse(item.value);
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
async function waitForAuthOutcome(page, priorGeneration) {
  try {
    const handle = await page.waitForFunction(
      ({ infix, scopeKey, prior }) => {
        if (location.pathname.startsWith('/auth')) return 'signed_out';
        let hasJwt = false;
        let generation = null;
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key) continue;
          if (key.includes(infix) && (localStorage.getItem(key) ?? '').length > 0) hasJwt = true;
          if (key === scopeKey) {
            try {
              generation = (JSON.parse(localStorage.getItem(key) ?? 'null'))?.sessionGeneration ?? null;
            } catch {
              generation = null;
            }
          }
        }
        if (hasJwt && typeof generation === 'string' && generation !== prior) {
          return 'valid';
        }
        return false;
      },
      { infix: JWT_KEY_INFIX, scopeKey: LOCAL_SESSION_SCOPE_KEY, prior: priorGeneration },
      { timeout: 60 * 1000 },
    );
    return await handle.jsonValue();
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
 * false when the button is absent (e.g. production build — the caller falls
 * back to the saved state with a clear warning, never a fake session).
 * Throws when the button is present but the login does not verify.
 */
async function tryDevTestLogin(page) {
  await page.goto(new URL('/auth/signin', BASE_URL).toString(), {
    waitUntil: 'domcontentloaded',
    timeout: 60 * 1000,
  });
  const button = page.getByTestId(DEV_TEST_BUTTON_TEST_ID);
  try {
    await button.waitFor({ timeout: 15 * 1000 });
  } catch {
    console.error('[axe] warning: no dev test login button — not a dev build; falling back to saved session');
    return false;
  }
  // Force-click: Expo's dev error-overlay root can win hit-testing in some
  // dev bundles even while empty. Presence was already gated by waitFor
  // above, so bypassing the hit-target check here is safe.
  await button.click({ force: true, timeout: 15 * 1000 });
  // First wait for the redirect into the app: the shared
  // `waitForAuthOutcome` helper reports 'signed_out' while still on /auth/*,
  // so it may only run once the login has navigated away.
  try {
    const appOrigin = new URL(page.url()).origin;
    await page.waitForURL((url) => url.origin === appOrigin && !url.pathname.startsWith('/auth'), {
      timeout: 60 * 1000,
    });
  } catch {
    throw new Error('dev test login did not leave /auth — run "npm run test:e2e:setup" for a manual OAuth login');
  }
  // Same bar as session reuse: JWT present AND the app verified it (fresh
  // local-session-scope generation), never a fixed sleep.
  const outcome = await waitForAuthOutcome(page, readPersistedScopeGeneration());
  if (outcome !== 'valid') {
    throw new Error('dev test login did not verify — run "npm run test:e2e:setup" for a manual OAuth login');
  }
  fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
  await page.context().storageState({ path: AUTH_FILE });
  console.error('[axe] dev test login verified by the app, session saved');
  return true;
}

/** Persists the refreshed/rotated session while the context is still open. */
async function writeBackSession(context) {
  try {
    fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
    await context.storageState({ path: AUTH_FILE });
  } catch (error) {
    console.error(`[axe] warning: could not write back session to ${AUTH_FILE}: ${error.message}`);
  }
}

/**
 * Waits for a real settled signal instead of a fixed clock. The page counts
 * as settled once it has rendered meaningful content AND no activity has been
 * observed for DOM_QUIET_MS, where activity is any of:
 *   - DOM mutations (hydration commits, data paints),
 *   - console output (notably the app's own `[sync-log]` lines: the restore
 *     sync streams `pull_page_fetched`/`apply_batch_start` continuously while
 *     local-first data is still landing, then goes silent after
 *     `cycle_complete`),
 *   - network requests, or websocket frames (the Convex sync socket stays
 *     chatty until the restore/watermark cycles finish, then goes silent).
 *
 * Mutation-only quiescence is not enough: the shell renders ~1s after load
 * and the synced data paints ~5s later with zero DOM mutations in between,
 * so a quiet window alone would audit the transient shell (and miss
 * violations such as scrollable-region-focusable that only exist once data
 * paints). `ceilingMs` (--settle) only caps the wait; on timeout the audit
 * proceeds with a warning.
 */
async function waitForDomStable(page, ceilingMs) {
  const started = Date.now();
  try {
    await page.waitForFunction(
      ({ quietMs, minText }) => {
        if (typeof window.__axeLastActivity !== 'number') return false;
        const main = document.querySelector('main');
        const text = (main?.innerText ?? document.body?.innerText ?? '').trim();
        return text.length >= minText && Date.now() - window.__axeLastActivity >= quietMs;
      },
      { quietMs: DOM_QUIET_MS, minText: DOM_MIN_TEXT_LENGTH },
      { timeout: ceilingMs },
    );
    console.error(`[axe] page settled after ${Date.now() - started}ms`);
  } catch {
    console.error(`[axe] warning: page did not settle within ${ceilingMs}ms; auditing anyway`);
  }
}

/**
 * Records page activity (console, network, websocket, errors) as a timestamp
 * the settle predicate can see. Fire-and-forget: the page may be mid-
 * navigation when an event lands, so failures are swallowed.
 */
function trackPageActivity(page) {
  const poke = () => {
    page
      .evaluate('try { window.__axeLastActivity = Date.now(); } catch (e) {}')
      .catch(() => {});
  };
  page.on('console', poke);
  page.on('pageerror', poke);
  page.on('request', poke);
  page.on('requestfinished', poke);
  page.on('requestfailed', poke);
  page.on('websocket', (ws) => {
    ws.on('framesent', poke);
    ws.on('framereceived', poke);
  });
}

function shortTarget(node) {
  const target = Array.isArray(node.target) ? node.target.join(' ') : String(node.target);
  return target.replace(/\s+/g, ' ').slice(0, 150);
}

function shortFailure(node) {
  return (node.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 220);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.route) {
    usage('A route is required.');
    process.exit(2);
  }
  if (!THEMES.has(options.theme)) {
    usage(`Unknown theme "${options.theme}" (expected: modern | modern-dark | cupcake).`);
    process.exit(2);
  }
  if (!Number.isFinite(options.settle) || options.settle <= 0) {
    usage(`Invalid --settle value (expected positive milliseconds).`);
    process.exit(2);
  }

  const route = options.route.startsWith('/') ? options.route : `/${options.route}`;
  const url = new URL(route, BASE_URL).toString();

  const { chromium } = await import('playwright');
  const server = await ensureServer();
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: !options.headed });
    const contextOptions = { baseURL: BASE_URL };
    if (fs.existsSync(AUTH_FILE)) {
      contextOptions.storageState = AUTH_FILE;
    } else {
      console.error(`[axe] warning: no saved session at ${AUTH_FILE}; will try the dev test login`);
    }
    const context = await browser.newContext(contextOptions);
    await context.addInitScript(
      ({ key, theme }) => {
        try {
          localStorage.setItem(key, theme);
        } catch {
          /* storage unavailable before an origin exists */
        }
        // Settle signal, installed before any page script on every
        // navigation. The observer MUST stay referenced on window: an
        // unreferenced MutationObserver can be garbage-collected and silently
        // stop reporting, which would make every page look settled instantly.
        try {
          window.__axeLastActivity = Date.now();
          window.__axeObserver = new MutationObserver(() => {
            window.__axeLastActivity = Date.now();
          });
          window.__axeObserver.observe(document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            characterData: true,
          });
        } catch {
          /* DOM unavailable before an origin exists */
        }
      },
      { key: THEME_KEY, theme: options.theme },
    );

    const page = await context.newPage();
    trackPageActivity(page);

    // Validate the saved session against the app's own verified-session
    // signal before auditing anything. A stale JWT would either bounce to
    // /auth/signin mid-audit or, worse, audit a signed-out shell.
    const priorGeneration = readPersistedScopeGeneration();
    await page.goto(new URL('/', BASE_URL).toString(), { waitUntil: 'domcontentloaded', timeout: 60 * 1000 });
    if ((await waitForAuthOutcome(page, priorGeneration)) === 'valid') {
      console.error('[axe] saved session verified by the app, reusing');
    } else if (await tryDevTestLogin(page)) {
      // Dev test login verified and saved its own state; continue to the audit.
    } else {
      console.error(
        `[axe] warning: proceeding with the saved session, which the app did not verify; ` +
          `guarded routes may redirect to /auth/signin (run "npm run test:e2e:setup")`,
      );
    }

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60 * 1000 });
    // Let Expo hydrate and local-first reads paint before auditing; without
    // this, axe can run on a transient shell (and miss a late auth redirect
    // or a violation that only exists once data paints).
    await waitForDomStable(page, options.settle);

    // A session that verified on '/' can still bounce on the target route
    // (e.g. a superseded token the route guard rejects). Recover unattended
    // with exactly one dev-login retry before giving up — never a fake
    // session, never a retry loop.
    let finalPath = new URL(page.url()).pathname;
    if (!route.startsWith('/auth') && finalPath.startsWith('/auth') && (await tryDevTestLogin(page))) {
      console.error('[axe] session bounced mid-run; dev test login succeeded, retrying the route once');
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60 * 1000 });
      await waitForDomStable(page, options.settle);
      finalPath = new URL(page.url()).pathname;
    }
    if (!route.startsWith('/auth') && finalPath.startsWith('/auth')) {
      throw new Error(`ended on ${finalPath} — session missing/expired (run "npm run test:e2e:setup")`);
    }

    const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();

    // Persist the refreshed/rotated session while the context is still open,
    // so a long batch does not hit the ~1h JWT TTL wall.
    await writeBackSession(context);

    const violations = results.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      count: v.nodes.length,
      nodes: v.nodes.slice(0, 4).map((n) => ({ target: shortTarget(n), failure: shortFailure(n) })),
    }));

    if (options.json) {
      console.log(
        JSON.stringify(
          {
            url: page.url(),
            theme: options.theme,
            tags: TAGS,
            passes: results.passes.length,
            violations,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(`[axe] ${url} (theme: ${options.theme})`);
      console.log(`Axe WCAG 2.1 A/AA — ${violations.length} violation(s), ${results.passes.length} pass(es)\n`);
      violations.forEach((v, i) => {
        console.log(`${i + 1}. ${v.id} (${v.impact}) x${v.count} — ${v.help}`);
        v.nodes.forEach((n) => {
          console.log(`     ${n.target}`);
          if (n.failure) console.log(`       ${n.failure}`);
        });
        console.log('');
      });
      console.log(violations.length === 0 ? 'Result: PASS' : 'Result: FAIL');
    }

    await context.close();
    process.exitCode = violations.length === 0 ? 0 : 1;
  } finally {
    if (browser) await browser.close();
    if (server.started && !options.keepServer) server.stop();
  }
}

main().catch((error) => {
  console.error(`[axe] error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
});
