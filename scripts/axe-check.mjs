// Reusable axe-core accessibility check for the guarded web routes.
//
// Turns the previous ad-hoc Playwright-MCP pattern (inject axe-core, run the
// WCAG 2.1 A/AA tags, print violations) into one committed, repeatable script.
//
// Usage:
//   node scripts/axe-check.mjs <route> [theme] [options]
//
//   <route>   App path to audit, e.g. /finance or /finance/budget
//   [theme]   cupcake (default) | modern
//
// Options:
//   --theme <name>   Same as the positional theme.
//   --settle <ms>    Wait after page load before auditing (default 2500).
//   --headed         Run a visible browser (debugging).
//   --keep-server    Do not stop a dev server this script started.
//   --json           Emit the raw result as JSON instead of the text report.
//
// WCAG 2.1 A + AA (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`) is enforced.
// Exit codes: 0 = zero violations, 1 = violations found, 2 = setup/run error.
//
// Auth: reuses the saved Playwright storage state (playwright/.auth/user.json)
// written by the e2e setup project. OAuth sign-in cannot be scripted.
//
// Server: reuses an already-running Expo web server on :8081, otherwise starts
// one and stops it again on exit (per AGENTS.md: reuse over restart).

import { AxeBuilder } from '@axe-core/playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import process from 'node:process';

const BASE_URL = process.env.AXE_BASE_URL ?? 'http://localhost:8081';
const AUTH_FILE = process.env.AXE_AUTH_FILE ?? 'playwright/.auth/user.json';
const THEME_KEY = 'recuerdos.ui.theme.name';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const THEMES = new Set(['cupcake', 'modern']);
const SERVER_TIMEOUT_MS = 180 * 1000;

function usage(message) {
  if (message) console.error(`[axe] ${message}\n`);
  console.error(
    'Usage: node scripts/axe-check.mjs <route> [theme] [--theme <name>] [--settle <ms>] [--headed] [--keep-server] [--json]',
  );
}

function parseArgs(argv) {
  const options = { route: null, theme: 'cupcake', headed: false, keepServer: false, json: false, settle: 2500 };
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
    usage(`Unknown theme "${options.theme}" (expected: cupcake | modern).`);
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
      console.error(`[axe] warning: no saved session at ${AUTH_FILE}; guarded routes may redirect to /auth/signin`);
    }
    const context = await browser.newContext(contextOptions);
    await context.addInitScript(
      ({ key, theme }) => {
        try {
          localStorage.setItem(key, theme);
        } catch {
          /* storage unavailable before an origin exists */
        }
      },
      { key: THEME_KEY, theme: options.theme },
    );

    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60 * 1000 });
    // Let Expo hydrate and local-first reads paint before auditing; without
    // this, axe can run on a transient shell (and miss a late auth redirect).
    await page.waitForTimeout(options.settle);

    const finalPath = new URL(page.url()).pathname;
    if (!route.startsWith('/auth') && finalPath.startsWith('/auth')) {
      throw new Error(
        `ended on ${finalPath} — session missing/expired (run "npm run test:e2e:setup")`,
      );
    }

    const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();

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
