import { expect, test, type Page } from '@playwright/test';

/**
 * M9 offline financial workflows (ADR 0011). Runs against the Go binary
 * serving the production build with a CLI-bootstrapped database (see
 * e2e/run-offline-finance-e2e.sh). Desktop Chromium evidence only —
 * the finance iPhone runbook is owner-verified separately
 * (docs/poc/ios-finance-validation-runbook.md, NOT RUN by agents).
 */

const OWNER = 'owner1';
const OWNER_PW = 'owner-password-123';
const MEMBER = 'member1';
const MEMBER_PW = 'member-password-123';

const uniq = (label: string) => `${label}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function ensureLoggedIn(page: Page, login: string, pw: string) {
  await page.goto('/');
  const either = page.getByTestId('login-name').or(page.getByTestId('finance-panel'));
  await expect(either).toBeVisible({ timeout: 15_000 });
  if (await page.getByTestId('login-name').isVisible()) {
    await page.getByTestId('login-name').fill(login);
    await page.getByTestId('login-password').fill(pw);
    await page.getByTestId('login-btn').click();
  }
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
  // Landing is the Summary page (task 11); the legacy inline forms
  // this spec drives still live on the panel routes until task 12.
  await page.getByTestId('domain-nav-finance-transactions').click();
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
}

async function createAccountUI(page: Page, name: string, visibility: 'shared' | 'private', opening?: string) {
  // Account form still lives on the legacy panel Accounts route (task 13).
  await page.getByTestId('domain-nav-finance-accounts').click();
  await page.getByTestId('new-account-btn').click();
  await expect(page.getByTestId('create-account-btn')).toBeVisible();
  await page.getByLabel('Account name').fill(name);
  if (visibility === 'private') {
    await page.getByTestId('account-visibility').click();
    await page.getByRole('option', { name: 'Private (only me)' }).click();
  }
  if (opening) await page.getByLabel(/Opening balance/).fill(opening);
  await page.getByTestId('create-account-btn').click();
  await expect(page.getByTestId('finance-notice')).toContainText('Account created.', { timeout: 15_000 });
  await expect(page.getByTestId('account-list')).toContainText(name, { timeout: 15_000 });
}

async function openTransactions(page: Page) {
  const nav = page.getByTestId('domain-nav-finance-transactions');
  if (await nav.isVisible().catch(() => false)) {
    await nav.click();
  } else {
    await page.getByTestId('domain-link-finance').click();
    await page.getByTestId('domain-nav-finance-transactions').click();
  }
  await expect(page.getByTestId('txn-add-btn')).toBeVisible({ timeout: 15_000 });
}

async function createTxnUI(page: Page, kind: 'Income' | 'Expense', amount: string, description: string) {
  await openTransactions(page);
  await page.getByTestId('txn-add-btn').click();
  await expect(page.getByTestId('txn-amount')).toBeVisible();
  await page.locator('label').filter({ hasText: new RegExp(`^${kind}$`) }).first().click();
  await page.getByTestId('txn-amount').fill(amount);
  await page.getByLabel('Description', { exact: true }).fill(description);
  await page.getByTestId('create-transaction-btn').click();
}

interface ServerTxn {
  id: string;
  description: string;
  amountMinor: number;
  revision: number;
  type: string;
  voidedAt?: string | null;
  transferId?: string;
}

async function serverTxns(page: Page): Promise<ServerTxn[]> {
  return page.evaluate(async () => {
    const res = await fetch('/api/v1/finance/transactions?limit=200');
    const body = (await res.json()) as { transactions: ServerTxn[] };
    return body.transactions;
  });
}

async function serverCountByDesc(page: Page, desc: string): Promise<number> {
  return (await serverTxns(page)).filter((t) => t.description === desc).length;
}

async function apiMutate(page: Page, method: string, path: string, body: unknown, idemKey: string): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(
    async ({ method, path, body, idemKey }) => {
      const csrfRes = await fetch('/api/v1/auth/csrf');
      const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
      const res = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken, 'Idempotency-Key': idemKey },
        body: JSON.stringify(body),
      });
      return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    },
    { method, path, body, idemKey },
  );
}

async function openSettings(page: Page) {
  await expect(page.getByTestId('user-menu-btn')).toBeVisible({ timeout: 15_000 });
  if (!(await page.getByTestId('settings-panel').isVisible().catch(() => false))) {
    await page.getByTestId('user-menu-btn').click();
    await page.getByTestId('user-menu-settings').click();
  }
  await expect(page.getByTestId('settings-panel')).toBeVisible({ timeout: 15_000 });
}

async function openFinance(page: Page) {
  // The legacy inline transaction form still lives on the panel
  // routes until task 12; navigate via the domain navbar when one
  // is mounted (finance routes), else by URL (from /settings).
  const nav = page.getByTestId('domain-nav-finance-transactions');
  if (await nav.isVisible().catch(() => false)) {
    await nav.click();
  } else {
    // From /settings (possibly offline): in-app navigation only.
    await page.getByTestId('domain-link-finance').click();
    await page.getByTestId('domain-nav-finance-transactions').click();
  }
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
}

/** Sync status (online/queued) lives in the Settings tab now; assert
 * there and return to the Finance view for subsequent steps. */
async function expectPending(page: Page, n: number, timeout = 15_000) {
  await openSettings(page);
  await expect(page.getByTestId('settings-pending')).toContainText(`${n} queued`, { timeout });
  await openFinance(page);
}

async function expectDelivered(page: Page, desc: string) {
  await expect
    .poll(async () => serverCountByDesc(page, desc), { timeout: 90_000, message: `server should hold ${desc} exactly once` })
    .toBe(1);
  await expectPending(page, 0, 60_000);
}

async function extractToken(page: Page, testId: string): Promise<string> {
  const text = (await page.getByTestId(testId).innerText()) ?? '';
  const match = text.match(/[A-Za-z0-9_-]{43}/);
  expect(match, `token not found in: ${text}`).toBeTruthy();
  return match![0];
}

test('offline create survives restart and delivers exactly once', async ({ page, context, browser }) => {
  test.setTimeout(300_000);
  const descA = uniq('Offline income');
  const descB = uniq('Offline expense');

  await test.step('member account provisioned for later tests', async () => {
    await ensureLoggedIn(page, OWNER, OWNER_PW);
    await openSettings(page);
    await page.getByTestId('create-invite-btn').click();
    await expect(page.getByTestId('created-invite-token')).toBeVisible();
    const token = await extractToken(page, 'created-invite-token');
    await openFinance(page);
    const memberCtx = await browser.newContext();
    const mp = await memberCtx.newPage();
    await mp.goto(`/?invite=${token}`);
    await mp.getByTestId('invite-login').fill(MEMBER);
    await mp.getByTestId('invite-password').fill(MEMBER_PW);
    await mp.getByTestId('invite-accept-btn').click();
    await expect(mp.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
    await memberCtx.close();
  });

  await createAccountUI(page, uniq('Joint'), 'shared', '1000');

  // Second page loaded ONLINE first (service-worker controlled), used
  // below for the offline relaunch. A page whose FIRST navigation is
  // offline is not SW-intercepted by Chrome (see poc.spec).
  const page2 = await context.newPage();
  await ensureLoggedIn(page2, OWNER, OWNER_PW);
  await page2.waitForFunction(
    async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active || !navigator.serviceWorker.controller) return false;
      const names = await caches.keys();
      for (const name of names) {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        const paths = keys.map((r) => new URL(r.url).pathname);
        if (paths.some((p) => p.endsWith('.wasm')) && paths.some((p) => p.includes('opfs-worker'))) return true;
      }
      return false;
    },
    undefined,
    { timeout: 20_000 },
  );

  await context.setOffline(true);
  await openSettings(page);
  await expect(page.getByTestId('settings-connectivity')).toContainText('offline', { timeout: 15_000 });
  await openFinance(page);

  await createTxnUI(page, 'Income', '2500', descA);
  await expect(page.locator('[data-testid="txn-item"]', { hasText: descA })).toBeVisible();
  await expect(page.locator('[data-testid="txn-item"]', { hasText: descA }).getByTestId('txn-pending-badge')).toBeVisible();
  await expectPending(page, 1);

  await createTxnUI(page, 'Expense', '10,00', descB);
  await expect(page.locator('[data-testid="txn-item"]', { hasText: descB })).toBeVisible();
  await expectPending(page, 2);

  // Restart: close the leader page, reload the SW-controlled second
  // page offline. The offline shell restore must show queued rows.
  await page.close();
  await page2.reload();
  await expect(page2.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
  await expect(page2.locator('[data-testid="txn-item"]', { hasText: descA })).toBeVisible({ timeout: 30_000 });
  await expect(page2.locator('[data-testid="txn-item"]', { hasText: descB })).toBeVisible({ timeout: 15_000 });
  await expectPending(page2, 2);

  await context.setOffline(false);
  await openSettings(page2);
  await expect(page2.getByTestId('settings-connectivity')).toContainText('online', { timeout: 15_000 });
  await openFinance(page2);
  await expectDelivered(page2, descA);
  await expectDelivered(page2, descB);
  await expect(page2.locator('[data-testid="txn-pending-badge"]')).toHaveCount(0);
});

test('response loss after server commit replays exactly once (create/update/void)', async ({ page }) => {
  test.setTimeout(300_000);
  await ensureLoggedIn(page, OWNER, OWNER_PW);
  await createAccountUI(page, uniq('JointRL'), 'shared', '1000');

  // --- create: server commits, response dropped, retry replays ---
  const descCreate = uniq('RespLoss create');
  let droppedCreate = false;
  await page.route('**/api/v1/finance/transactions', async (route) => {
    if (!droppedCreate && route.request().method() === 'POST') {
      droppedCreate = true;
      await route.fetch(); // server applies the mutation
      await route.abort('internetdisconnected'); // client never sees the response
      return;
    }
    await route.continue();
  });
  await createTxnUI(page, 'Expense', '33,00', descCreate);
  await expect(page.locator('[data-testid="txn-item"]', { hasText: descCreate })).toBeVisible();
  await expectDelivered(page, descCreate);
  await page.unrouteAll({ behavior: 'wait' });

  // --- update: same treatment on PATCH ---
  const descUpdate = uniq('RespLoss update');
  await createTxnUI(page, 'Expense', '40,00', descUpdate);
  await expect(page.getByTestId('finance-notice')).toContainText('Transaction synchronized.', { timeout: 15_000 });
  const seedUpdate = (await serverTxns(page)).find((t) => t.description === descUpdate)!;
  let droppedUpdate = false;
  await page.route('**/api/v1/finance/transactions/*', async (route) => {
    if (!droppedUpdate && route.request().method() === 'PATCH') {
      droppedUpdate = true;
      await route.fetch();
      await route.abort('internetdisconnected');
      return;
    }
    await route.continue();
  });
  const row = page.locator('[data-testid="txn-item"]', { hasText: descUpdate });
  await row.getByRole('button', { name: 'Edit' }).click();
  await page.getByTestId('transaction-sheet').getByLabel('Amount (€)').fill('45');
  await page.getByTestId('txn-edit-save').click();
  await expect
    .poll(
      async () => {
        const cur = (await serverTxns(page)).find((t) => t.id === seedUpdate.id);
        return cur ? `${cur.amountMinor}@${cur.revision}` : 'missing';
      },
      { timeout: 90_000 },
    )
    .toBe('-4500@2'); // exactly one revision bump despite the dropped response
  await expectPending(page, 0, 60_000);
  await page.unrouteAll({ behavior: 'wait' });

  // --- void: same treatment on DELETE ---
  const descVoid = uniq('RespLoss void');
  await createTxnUI(page, 'Expense', '12,00', descVoid);
  await expect(page.getByTestId('finance-notice')).toContainText('Transaction synchronized.', { timeout: 15_000 });
  const seedVoid = (await serverTxns(page)).find((t) => t.description === descVoid)!;
  let droppedVoid = false;
  await page.route('**/api/v1/finance/transactions/*', async (route) => {
    if (!droppedVoid && route.request().method() === 'DELETE') {
      droppedVoid = true;
      await route.fetch();
      await route.abort('internetdisconnected');
      return;
    }
    await route.continue();
  });
  const vrow = page.locator('[data-testid="txn-item"]', { hasText: descVoid });
  await vrow.getByRole('button', { name: 'Void' }).click();
  await vrow.getByRole('button', { name: 'Confirm void' }).click();
  await expect
    .poll(
      async () => {
        const cur = (await serverTxns(page)).find((t) => t.id === seedVoid.id);
        return cur?.voidedAt ? `voided@${cur.revision}` : 'not-voided';
      },
      { timeout: 90_000 },
    )
    .toBe('voided@2');
  await expectPending(page, 0, 60_000);
  await page.unrouteAll({ behavior: 'wait' });
});

test('offline edit conflict: discard and re-apply against latest revision', async ({ page, context, browser }) => {
  test.setTimeout(300_000);
  await ensureLoggedIn(page, OWNER, OWNER_PW);
  await createAccountUI(page, uniq('JointCF'), 'shared', '1000');

  const bumpViaSecondSession = async (txnId: string, amountMinor: number, key: string) => {
    const ctx2 = await browser.newContext();
    const p2 = await ctx2.newPage();
    await ensureLoggedIn(p2, OWNER, OWNER_PW);
    const cur = (await serverTxns(p2)).find((t) => t.id === txnId)!;
    const res = await apiMutate(p2, 'PATCH', `/api/v1/finance/transactions/${txnId}`, { amountMinor, expectedRevision: cur.revision }, key);
    expect(res.status, `second-session bump: ${JSON.stringify(res.json)}`).toBe(200);
    await ctx2.close();
    return cur.revision + 1;
  };

  // Discard path.
  const desc1 = uniq('Conflict discard');
  await createTxnUI(page, 'Expense', '50,00', desc1);
  await expect(page.getByTestId('finance-notice')).toContainText('Transaction synchronized.', { timeout: 15_000 });
  const seed1 = (await serverTxns(page)).find((t) => t.description === desc1)!;

  await context.setOffline(true);
  const row1 = page.locator('[data-testid="txn-item"]', { hasText: desc1 });
  await row1.getByRole('button', { name: 'Edit' }).click();
  await page.getByTestId('transaction-sheet').getByLabel('Amount (€)').fill('55');
  await page.getByTestId('txn-edit-save').click();
  await expectPending(page, 1);
  await bumpViaSecondSession(seed1.id, -6000, uniq('bump1'));

  await context.setOffline(false);
  const conflict1 = page.getByTestId('finance-conflict');
  await expect(conflict1).toBeVisible({ timeout: 60_000 });
  await expect(conflict1).toContainText('55,00');
  await expect(conflict1).toContainText('60,00');
  await expectPending(page, 0, 60_000);
  // No silent overwrite: server still holds the second session's value.
  let cur1 = (await serverTxns(page)).find((t) => t.id === seed1.id)!;
  expect(cur1.amountMinor).toBe(-6000);
  await conflict1.getByRole('button', { name: 'Discard my change' }).click();
  await expect(page.getByTestId('finance-conflict')).toHaveCount(0);
  cur1 = (await serverTxns(page)).find((t) => t.id === seed1.id)!;
  expect(cur1.amountMinor).toBe(-6000);

  // Re-apply path.
  const desc2 = uniq('Conflict reapply');
  await createTxnUI(page, 'Expense', '70,00', desc2);
  await expect(page.getByTestId('finance-notice')).toContainText('Transaction synchronized.', { timeout: 15_000 });
  const seed2 = (await serverTxns(page)).find((t) => t.description === desc2)!;
  await context.setOffline(true);
  const row2 = page.locator('[data-testid="txn-item"]', { hasText: desc2 });
  await row2.getByRole('button', { name: 'Edit' }).click();
  await page.getByTestId('transaction-sheet').getByLabel('Amount (€)').fill('75');
  await page.getByTestId('txn-edit-save').click();
  await expectPending(page, 1);
  await bumpViaSecondSession(seed2.id, -8000, uniq('bump2'));
  await context.setOffline(false);
  const conflict2 = page.getByTestId('finance-conflict');
  await expect(conflict2).toBeVisible({ timeout: 60_000 });
  await conflict2.getByTestId('conflict-reapply').click();
  await expect
    .poll(
      async () => {
        const cur = (await serverTxns(page)).find((t) => t.id === seed2.id);
        return cur ? `${cur.amountMinor}@${cur.revision}` : 'missing';
      },
      { timeout: 90_000 },
    )
    .toBe('-7500@3'); // re-applied once on top of the bumped revision
  await expect(page.getByTestId('finance-conflict')).toHaveCount(0);
});

test('offline transfer is atomic and obeys ADR 0010 projections', async ({ page, context, browser }) => {
  test.setTimeout(300_000);
  await ensureLoggedIn(page, OWNER, OWNER_PW);
  const sharedName = uniq('JointXfer');
  const privName = uniq('OwnerSecretXfer');
  await createAccountUI(page, sharedName, 'shared', '1000');
  await createAccountUI(page, uniq('JointXfer2'), 'shared', '100');
  await createAccountUI(page, privName, 'private', '0');

  const desc = uniq('Offline move');
  await context.setOffline(true);
  await openTransactions(page);
  await page.getByTestId('txn-add-btn').click();
  await page.locator('label').filter({ hasText: /^Transfer$/ }).first().click();
  await page.getByTestId('transfer-from').click();
  await page.getByRole('option', { name: `${sharedName} (shared)` }).click();
  await page.getByTestId('transfer-to').click();
  await page.getByRole('option', { name: `${privName} (private)` }).click();
  await page.getByTestId('transfer-amount').fill('120');
  await page.getByLabel('Description (optional)').fill(desc);
  await page.getByTestId('create-transfer-btn').click();
  await expectPending(page, 1);
  const pendingRows = page.locator('[data-testid="txn-item"]', { hasText: desc });
  await expect(pendingRows).toHaveCount(2);

  await context.setOffline(false);
  await expectPending(page, 0, 90_000);
  await expect
    .poll(async () => serverCountByDesc(page, desc), { timeout: 60_000 })
    .toBe(2); // exactly two legs, one atomic transfer

  const legs = (await serverTxns(page)).filter((t) => t.description === desc);
  const transferId = legs[0].transferId!;
  expect(transferId).toBeTruthy();
  const sharedLeg = legs.find((t) => t.amountMinor < 0)!;
  const privLeg = legs.find((t) => t.amountMinor > 0)!;

  // Bob (member): only the shared leg, plain expense, no association
  // fields or private metadata anywhere in the raw body.
  const bobCtx = await browser.newContext();
  const bob = await bobCtx.newPage();
  await ensureLoggedIn(bob, MEMBER, MEMBER_PW);
  const bobProbe = await bob.evaluate(
    async ({ sharedLegId, transferId, privLegId }) => {
      const legRes = await fetch(`/api/v1/finance/transactions/${sharedLegId}`);
      const legBody = await legRes.text();
      const transferRes = await fetch(`/api/v1/finance/transfers/${transferId}`);
      const hiddenLegRes = await fetch(`/api/v1/finance/transactions/${privLegId}`);
      const missingLegRes = await fetch('/api/v1/finance/transactions/no-such-txn');
      return {
        legStatus: legRes.status,
        legBody,
        legType: (JSON.parse(legBody) as { type?: string }).type,
        transferStatus: transferRes.status,
        transferBody: await transferRes.text(),
        hiddenStatus: hiddenLegRes.status,
        hiddenBody: await hiddenLegRes.text(),
        missingStatus: missingLegRes.status,
        missingBody: await missingLegRes.text(),
      };
    },
    { sharedLegId: sharedLeg.id, transferId, privLegId: privLeg.id },
  );
  expect(bobProbe.legStatus).toBe(200);
  expect(bobProbe.legType).toBe('expense');
  for (const leaked of ['transfer_leg', 'counterpart', transferId, privLeg.id, privName]) {
    expect(bobProbe.legBody, `bob leaked ${leaked}`).not.toContain(leaked);
  }
  expect(bobProbe.transferStatus).toBe(404);
  expect(bobProbe.hiddenStatus).toBe(404);
  expect(bobProbe.hiddenBody).toBe(bobProbe.missingBody);

  // Owner sees the linked transfer detail.
  const ownerDetail = await page.evaluate(async (tid: string) => {
    const res = await fetch(`/api/v1/finance/transfers/${tid}`);
    return { status: res.status, body: await res.text() };
  }, transferId);
  expect(ownerDetail.status).toBe(200);
  expect(ownerDetail.body).toContain(transferId);

  // Remaining visibility combinations via API-created transfers
  // (the offline-created transfer above proves the outbox path; the
  // projection matrix itself is endpoint-level, cf. Go suite).
  const combos = await page.evaluate(async (label: string) => {
    const csrfRes = await fetch('/api/v1/auth/csrf');
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const accts = ((await (await fetch('/api/v1/finance/accounts?archived=true')).json()) as {
      accounts: Array<{ id: string; visibility: string; ownerUserId?: string; name: string }>;
    }).accounts;
    const shared = accts.filter((a) => a.visibility === 'shared');
    const priv = accts.find((a) => a.visibility === 'private')!;
    const mk = async (from: string, to: string, amt: number, desc: string) => {
      const res = await fetch('/api/v1/finance/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken, 'Idempotency-Key': desc },
        body: JSON.stringify({ fromAccountId: from, toAccountId: to, amountMinor: amt, transactionDate: '2026-06-01', description: desc }),
      });
      return res.status;
    };
    const dSS = `${label} ss`;
    const dPS = `${label} ps`;
    const dPP = `${label} pp`;
    const secondShared = shared.find((a) => a.id !== shared[0].id) ?? shared[0];
    const r1 = await mk(shared[0].id, secondShared.id, 100, dSS);
    const r2 = await mk(priv.id, shared[0].id, 100, dPS);
    const r3 = await mk(priv.id, priv.id, 100, dPP); // same-account: must be rejected
    return { dSS, dPS, dPP, r1, r2, r3 };
  }, uniq('combo'));
  expect(combos.r1).toBe(201);
  expect(combos.r2).toBe(201);
  expect(combos.r3).toBe(422);
  const bobList = await bob.evaluate(async () => {
    const res = await fetch('/api/v1/finance/transactions?limit=200');
    return (await res.json()) as { transactions: ServerTxn[] };
  });
  const bobDescs = bobList.transactions.map((t) => t.description);
  expect(bobDescs.filter((d) => d === combos.dSS)).toHaveLength(2); // shared->shared: bob sees both
  expect(bobDescs.filter((d) => d === combos.dPS)).toHaveLength(1); // private->shared: shared leg only
  expect(bobDescs.filter((d) => d === combos.dPP)).toHaveLength(0); // private->private: nothing
  await bobCtx.close();
});

test('principal isolation and logout policy', async ({ page, context, browser }) => {
  test.setTimeout(300_000);
  await ensureLoggedIn(page, OWNER, OWNER_PW);
  await createAccountUI(page, uniq('JointIso'), 'shared', '1000');

  // Block delivery at the transport while "online" (navigator says
  // online, requests fail): logout must be blocked with sync-now.
  const descBlocked = uniq('Alice blocked');
  await context.setOffline(true);
  await createTxnUI(page, 'Expense', '5,00', descBlocked);
  await expectPending(page, 1);
  await page.route('**/api/v1/finance/transactions', (route) => route.abort('internetdisconnected'));
  await context.setOffline(false);
  await page.getByTestId('user-menu-btn').click();
  await page.getByTestId('user-menu-logout').click();
  const modal = page.getByTestId('logout-pending-modal');
  await expect(modal.getByTestId('logout-sync-now')).toBeVisible({ timeout: 15_000 });
  await modal.getByTestId('logout-sync-now').click();
  await expect(page.getByTestId('finance-panel')).toBeVisible(); // still logged in
  await page.unrouteAll({ behavior: 'wait' });
  await expectDelivered(page, descBlocked);

  // Queue offline, kill the session, and sign in as Bob in the same
  // browser profile: Alice's queue must never deliver as Bob.
  const descSecret = uniq('Alice queued secret');
  await context.setOffline(true);
  await createTxnUI(page, 'Expense', '7,00', descSecret);
  await expectPending(page, 1);
  await context.clearCookies();
  await context.setOffline(false);
  await ensureLoggedIn(page, MEMBER, MEMBER_PW);
  await page.waitForTimeout(3_000); // give any buggy cross-replay a chance
  expect(await serverCountByDesc(page, descSecret)).toBe(0);
  const namespaces = await page.evaluate(async () => {
    const dbs = await (indexedDB as unknown as { databases(): Promise<Array<{ name?: string }>> }).databases();
    return dbs.map((d) => d.name ?? '');
  });
  expect(namespaces.filter((n) => n.includes('-outbox'))).toHaveLength(2);

  // Bob logs out normally (no pending work of his own), Alice returns:
  // her queue is intact and delivers exactly once under her session.
  await page.getByTestId('user-menu-btn').click();
  await page.getByTestId('user-menu-logout').click();
  await expect(page.getByTestId('login-screen')).toBeVisible({ timeout: 15_000 });
  await ensureLoggedIn(page, OWNER, OWNER_PW);
  await expectDelivered(page, descSecret);

  // Offline discard flow: deliberate two-step confirmation, no loss
  // without it, and the discarded change never reaches the server.
  const descDiscard = uniq('Alice discard');
  await context.setOffline(true);
  await createTxnUI(page, 'Expense', '9,00', descDiscard);
  await expectPending(page, 1);
  await page.getByTestId('user-menu-btn').click();
  await page.getByTestId('user-menu-logout').click();
  const modal2 = page.getByTestId('logout-pending-modal');
  await expect(modal2.getByTestId('logout-pending-list')).toContainText('New transaction', { timeout: 15_000 });
  await modal2.getByTestId('logout-discard').click();
  await modal2.getByTestId('logout-discard-confirm').click();
  await expect(page.getByTestId('login-screen')).toBeVisible({ timeout: 15_000 });
  await context.setOffline(false);
  await ensureLoggedIn(page, OWNER, OWNER_PW);
  await expectPending(page, 0);
  expect(await serverCountByDesc(page, descDiscard)).toBe(0);
  void browser;
});

test('multi-tab: pending is leader-local, follower cannot queue, rows converge', async ({ page, context }) => {
  test.setTimeout(300_000);
  await ensureLoggedIn(page, OWNER, OWNER_PW);
  await createAccountUI(page, uniq('JointTabs'), 'shared', '1000');
  await page.getByTestId('domain-nav-finance-transactions').click();
  await page.getByTestId('txn-add-btn').click();
  await expect(page.getByTestId('create-transaction-btn')).toBeEnabled({ timeout: 15_000 });
  await page.keyboard.press('Escape');

  const page2 = await context.newPage();
  await ensureLoggedIn(page2, OWNER, OWNER_PW);
  await openSettings(page2);
  await expect(page2.getByTestId('settings-pending')).toBeVisible({ timeout: 15_000 });
  await openFinance(page2);

  const desc = uniq('TwoTab note');
  await context.setOffline(true);
  await createTxnUI(page, 'Expense', '3,00', desc);
  await expectPending(page, 1);
  await expect(page.locator('[data-testid="txn-item"]', { hasText: desc })).toBeVisible();

  // Follower tab: no optimistic row (leader-local by design) and its
  // own queue controls are disabled (another tab owns sync).
  await expect(page2.locator('[data-testid="txn-item"]', { hasText: desc })).toHaveCount(0, { timeout: 5_000 });
  await page2.getByTestId('txn-add-btn').click();
  await expect(page2.getByTestId('create-transaction-btn')).toBeDisabled({ timeout: 15_000 });

  await context.setOffline(false);
  await expectDelivered(page, desc);
  // Committed rows converge in the settled follower (coordinator
  // fan-out; foregrounding triggers the panel's visibility refetch,
  // the documented bound for the acquisition-window limitation in
  // OFFLINE_AND_SYNC §2 finding 8).
  await page2.bringToFront();
  await expect(page2.locator('[data-testid="txn-item"]', { hasText: desc })).toBeVisible({ timeout: 30_000 });
});

test('storage failure disables offline writes without false claims', async ({ browser }) => {
  test.setTimeout(180_000);

  // Startup failure: IndexedDB unavailable -> banner + disabled controls.
  const ctxBad = await browser.newContext();
  await ctxBad.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new Error('IndexedDB blocked (diagnostic)');
      },
    });
  });
  const bad = await ctxBad.newPage();
  await ensureLoggedIn(bad, OWNER, OWNER_PW);
  await expect(bad.getByTestId('finance-storage-warning')).toBeVisible({ timeout: 15_000 });
  await bad.getByTestId('txn-add-btn').click();
  await expect(bad.getByTestId('create-transaction-btn')).toBeDisabled();
  await bad.locator('label').filter({ hasText: /^Transfer$/ }).first().click();
  await expect(bad.getByTestId('create-transfer-btn')).toBeDisabled();
  await ctxBad.close();

  // Runtime failure: writes start failing after a healthy init. The
  // queue attempt must surface an error and claim no durable save.
  const ctx2 = await browser.newContext();
  const page = await ctx2.newPage();
  await ensureLoggedIn(page, OWNER, OWNER_PW);
  await createAccountUI(page, uniq('JointQuota'), 'shared', '1000');
  await page.evaluate(() => {
    const storeProto = (
      window as unknown as { IDBObjectStore: { prototype: Record<string, unknown> } }
    ).IDBObjectStore.prototype;
    storeProto.put = () => {
      throw new Error('QuotaExceededError (diagnostic)');
    };
  });
  const desc = uniq('Quota loss');
  await page.getByTestId('domain-nav-finance-transactions').click();
  await page.getByTestId('txn-add-btn').click();
  await page.getByTestId('txn-amount').fill('4,00');
  await page.getByLabel('Description', { exact: true }).fill(desc);
  // The create button itself is enabled (storage was healthy at init);
  // the failure must surface instead of aqueued/saved claim.
  await page.getByTestId('create-transaction-btn').click();
  await expect(page.getByTestId('finance-error')).toContainText('could not be saved', { timeout: 20_000 });
  await expect(page.locator('[data-testid="txn-item"]', { hasText: desc })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expectPending(page, 0);
  await ctx2.close();
});
