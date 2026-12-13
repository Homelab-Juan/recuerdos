import { expect, test, type Page } from '@playwright/test';

/**
 * Slice-2 PoC browser evidence. Runs against the Go server (POC_DEV_MODE=1)
 * serving the production build. Desktop Chrome only — iOS Home Screen PWA
 * behavior is explicitly NOT proven by these tests (see slice-2 report).
 */

const runId = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const unique = (label: string) => `${label}-${runId}`;

async function expectNoStorageError(page: Page) {
  await expect(page.getByTestId('poc-storage-error')).toHaveCount(0);
}

/** The SW precaches asynchronously; going offline before it settles races
 *  the install (shell cached but wasm/worker assets not yet). Wait until
 *  the SW is active and the OPFS assets are in its cache. */
async function waitForSwPrecache(page: Page) {
  await page.waitForFunction(
    async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active || !navigator.serviceWorker.controller) return false;
      const names = await caches.keys();
      for (const name of names) {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        const paths = keys.map((r) => new URL(r.url).pathname);
        if (
          paths.some((p) => p.endsWith('.wasm')) &&
          paths.some((p) => p.includes('opfs-worker'))
        ) {
          return true;
        }
      }
      return false;
    },
    undefined,
    { timeout: 20_000 },
  );
}

/** Wait until the initial online sync has settled (runtime ready, list not
 *  loading/erroring). Going offline mid-initial-fetch is a different fault
 *  path than the one under test here. */
async function waitForInitialLoad(page: Page) {
  await expect(page.getByTestId('poc-pending')).toBeVisible();
  await expect(page.getByText('Loading notes…')).toHaveCount(0);
  await expect(
    page.getByText('Could not load notes (no restored copy available).'),
  ).toHaveCount(0);
}

async function serverNotes(page: Page, principal: string): Promise<string[]> {
  return page.evaluate(async (p) => {
    const res = await fetch('/api/v1/poc/notes', { headers: { 'X-Poc-Principal': p } });
    const body = (await res.json()) as { notes: Array<{ text: string }> };
    return body.notes.map((n) => n.text);
  }, principal);
}

async function addNote(page: Page, text: string) {
  await page.getByTestId('poc-note-input').fill(text);
  await page.getByTestId('poc-add-btn').click();
}

test('online add, server acknowledgement, reload persistence', async ({ page }) => {
  const text = unique('online-note');
  await page.goto('/');
  await expectNoStorageError(page);
  await expect(page.getByTestId('poc-panel')).toBeVisible();

  await addNote(page, text);
  await expect(page.getByTestId('poc-note-item').filter({ hasText: text })).toBeVisible();
  await expect(page.getByTestId('poc-outcome')).toContainText('Server acknowledged', {
    timeout: 30_000,
  });

  const serverSide = await serverNotes(page, 'alice');
  expect(serverSide.filter((t) => t === text)).toHaveLength(1);

  await page.reload();
  await expectNoStorageError(page);
  await expect(page.getByTestId('poc-note-item').filter({ hasText: text })).toBeVisible({
    timeout: 30_000,
  });
});

test('offline queue survives reload + offline start, delivers exactly once', async ({
  page,
  context,
}) => {
  // Retry backoff (exp. to ~60s cap, persisted retryCount) can delay
  // post-reconnect delivery beyond the default test timeout.
  test.setTimeout(300_000);
  const text = unique('offline-note');
  const seedText = unique('seed-note');
  await page.goto('/');
  await expectNoStorageError(page);
  await waitForSwPrecache(page);
  await waitForInitialLoad(page);

  // Seed a server-acknowledged note online (proves OPFS restore below).
  await addNote(page, seedText);
  await expect(page.getByTestId('poc-outcome')).toContainText('Server acknowledged', {
    timeout: 30_000,
  });

  // Second page loaded online first (SW-controlled); used below for the
  // offline-start navigation, mirroring an installed PWA relaunch. A page
  // whose FIRST navigation is offline is not SW-intercepted by Chrome.
  const page2 = await context.newPage();
  await page2.goto('/');

  await context.setOffline(true);
  await addNote(page, text);
  // Optimistic visibility + durable queue (pending > 0) while offline,
  // on the leader tab (page).
  await expect(page.getByTestId('poc-note-item').filter({ hasText: text })).toBeVisible();
  await expect(page.getByTestId('poc-pending')).toContainText(/pending: [1-9]/, {
    timeout: 15_000,
  });

  // Offline start on page2: SW serves the shell, OPFS restores the synced
  // seed note. The pending optimistic note is leader-local state, so the
  // follower tab does not show it yet (by design).
  await page2.goto('/');
  await expectNoStorageError(page2);
  await expect(page2.getByTestId('poc-note-item').filter({ hasText: seedText })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page2.getByTestId('poc-note-item').filter({ hasText: text })).toHaveCount(0);

  // Close the leader and relaunch (fresh navigation, still offline): the
  // new runtime must restore the durable outbox entry on init and re-apply
  // its optimistic state. (An already-running follower tab was NOT observed
  // to promote within 30s in this Chrome build — see slice-2 report.)
  await page.close();
  await page2.goto('/');
  await expect(page2.getByTestId('poc-note-item').filter({ hasText: text })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page2.getByTestId('poc-pending')).toContainText(/pending: [1-9]/, {
    timeout: 15_000,
  });

  // Back online: the relaunched leader delivers exactly once (waiting out
  // the persisted exponential backoff, capped ~60s by the retry policy).
  // Poll the SERVER first (ground truth), then the pending badge.
  await context.setOffline(false);
  await expect
    .poll(async () => (await serverNotes(page2, 'alice')).filter((t) => t === text), {
      timeout: 180_000,
      message: 'server should eventually hold exactly the delivered note',
    })
    .toHaveLength(1);
  // Badge is poll-based; in a background page its timer is throttled by
  // Chrome. Focusing the relaunched page (as a user would) resumes it.
  await page2.bringToFront();
  await expect(page2.getByTestId('poc-pending')).toContainText('pending: 0', {
    timeout: 60_000,
  });
});

test("one principal's queued operation never replays under another principal", async ({
  page,
  context,
}) => {
  const text = unique('alice-secret-note');
  await page.goto('/');
  await expectNoStorageError(page);
  await waitForSwPrecache(page);
  await waitForInitialLoad(page);

  await context.setOffline(true);
  await addNote(page, text);
  await expect(page.getByTestId('poc-pending')).toContainText(/pending: [1-9]/, {
    timeout: 15_000,
  });

  // Switch to bob while offline; come back online AS BOB.
  // (Mantine's radio input is visually hidden; click its label.)
  await page.locator('label').filter({ hasText: /^bob$/ }).first().click();
  await expect(page.getByTestId('poc-note-item').filter({ hasText: text })).toHaveCount(0);
  await context.setOffline(false);
  await page.waitForTimeout(3_000); // give any (buggy) cross-replay a chance
  await expect(page.getByTestId('poc-pending')).toContainText('pending: 0');

  expect((await serverNotes(page, 'bob')).filter((t) => t === text)).toHaveLength(0);
  expect((await serverNotes(page, 'alice')).filter((t) => t === text)).toHaveLength(0);

  // Back to alice: her queue is intact and now delivers exactly once.
  await page.locator('label').filter({ hasText: /^alice$/ }).first().click();
  await expect(page.getByTestId('poc-note-item').filter({ hasText: text })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId('poc-pending')).toContainText(/pending: [1-9]/, {
    timeout: 15_000,
  });
  await expect(page.getByTestId('poc-pending')).toContainText('pending: 0', { timeout: 30_000 });
  expect((await serverNotes(page, 'alice')).filter((t) => t === text)).toHaveLength(1);
});

test('health banner tracks connectivity changes without reload', async ({ page, context }) => {
  // Regression (found on real iOS, M5 §14): reopening the installed PWA
  // offline set the red "API unreachable" banner, and it stayed red after
  // reconnecting + successful sync because health was fetched only on
  // mount. The banner must track connectivity in both directions.
  await page.goto('/');
  await expect(page.getByText('API ok')).toBeVisible({ timeout: 15_000 });

  await context.setOffline(true);
  await expect(page.getByText('API unreachable')).toBeVisible({ timeout: 15_000 });

  await context.setOffline(false);
  await expect(page.getByText('API ok')).toBeVisible({ timeout: 15_000 });
});

test('second tab shares persisted rows via the collection coordinator', async ({ context }) => {
  const text = unique('two-tab-note');
  const page1 = await context.newPage();
  await page1.goto('/');
  await expectNoStorageError(page1);
  await expect(page1.getByTestId('poc-panel')).toBeVisible();

  const page2 = await context.newPage();
  await page2.goto('/');
  await expectNoStorageError(page2);
  await expect(page2.getByTestId('poc-panel')).toBeVisible();
  // Wait for page2's runtime + initial load to settle before page1 commits.
  // Contract under test: an initialized follower observes the coordinator
  // owner's committed rows without a reload. A follower whose *initial*
  // load straddles a leader commit can miss that commit and stay stale
  // until a refetch/reload — verified RC limitation (CI run 49000884758;
  // OFFLINE_AND_SYNC §2 finding 8), deliberately not claimed here.
  await waitForInitialLoad(page2);

  await addNote(page1, text);
  // Foreground the follower: its panel refetches on visibilitychange /
  // window focus (the shipped mitigation for the acquisition-window
  // limitation in OFFLINE_AND_SYNC §2 finding 8 — a commit landing
  // during the follower's initial acquisition can be superseded by
  // its snapshot on slow runners; settled-follower-only convergence
  // flaked in CI run 49020739446 after passing 49020486685). In CI's
  // headless Chromium, bringToFront() may not fire visibilitychange
  // at all (every page reports visible) and a single foreground
  // refetch can still be superseded while the follower settles — so
  // re-fire the foreground trigger while polling, as a real user
  // tabbing back and forth would. Still no reload: convergence must
  // come through the panel's own refetch-on-foreground path.
  await page2.bringToFront();
  await expect
    .poll(
      async () => {
        await page2.evaluate(() => {
          window.dispatchEvent(new Event('focus'));
          document.dispatchEvent(new Event('visibilitychange'));
        });
        return page2.getByTestId('poc-note-item').filter({ hasText: text }).count();
      },
      { timeout: 30_000, intervals: [250, 500, 1000, 2000] },
    )
    .toBeGreaterThan(0);
});
