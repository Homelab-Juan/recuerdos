import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * M7 finance-core browser evidence. Runs against the Go binary serving
 * the production build with a REAL database provisioned by CLI
 * bootstrap (see e2e/run-finance-e2e.sh). Covers the two-user
 * shared/private flows through the UI plus direct API probes for the
 * existence-hiding and transfer-projection guarantees.
 */

const OWNER = 'owner1';
const OWNER_PW = 'owner-password-123';
const MEMBER = 'member1';
const MEMBER_PW = 'member-password-123';

async function loginUI(page: Page, login: string, pw: string) {
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await page.getByTestId('login-name').fill(login);
  await page.getByTestId('login-password').fill(pw);
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
}

async function logoutUI(page: Page) {
  await page.getByTestId('user-menu-btn').click();
  await page.getByTestId('user-menu-logout').click();
  await expect(page.getByTestId('login-screen')).toBeVisible({ timeout: 15_000 });
}

async function extractToken(page: Page, testId: string): Promise<string> {
  const text = (await page.getByTestId(testId).innerText()) ?? '';
  const match = text.match(/[A-Za-z0-9_-]{43}/);
  expect(match, `token not found in: ${text}`).toBeTruthy();
  return match![0];
}

async function pickSelect(page: Page, testId: string, option: string) {
  await page.getByTestId(testId).click();
  await page.getByRole('option', { name: option }).click();
}

test('finance core: two-user shared/private flows and transfer privacy', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  let privateId = '';

  await test.step('owner creates shared + private accounts', async () => {
    await loginUI(page, OWNER, OWNER_PW);
    // Accounts administration lives on the Accounts page (task 11);
    // the legacy inline form is still there until task 13.
    await page.getByTestId('domain-nav-finance-accounts').click();
    await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('new-account-btn').click();
    await page.getByLabel('Account name').fill('Joint checking');
    await page.getByLabel(/Opening balance/).fill('1000');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Account created.', { timeout: 15_000 });
    await expect(page.getByTestId('account-list')).toContainText('Joint checking', { timeout: 15_000 });
    await expect(page.getByTestId('account-list')).toContainText('1.000,00');

    await page.getByTestId('new-account-btn').click();
    await page.getByLabel('Account name').fill('Owner secret savings');
    await page.getByTestId('account-visibility').click();
    await page.getByRole('option', { name: 'Private (only me)' }).click();
    await page.getByLabel(/Opening balance/).fill('500');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Account created.', { timeout: 15_000 });
    await expect(page.getByTestId('account-list')).toContainText('Owner secret savings', {
      timeout: 15_000,
    });

    const probe = await page.evaluate(async () => {
      const res = await fetch('/api/v1/finance/accounts?archived=true');
      const body = (await res.json()) as {
        accounts: Array<{ id: string; name: string; visibility: string }>;
      };
      const priv = body.accounts.find((a) => a.visibility === 'private');
      const csrfRes = await fetch('/api/v1/auth/csrf');
      const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
      return { privateId: priv?.id ?? '', csrfToken };
    });
    expect(probe.privateId, 'owner private account id').toBeTruthy();
    privateId = probe.privateId;
  });

  await test.step('owner enters income and expense; stale edit conflicts', async () => {
    await page.getByTestId('domain-nav-finance-transactions').click();
    await page.getByTestId('txn-add-btn').click();
    await expect(page.getByTestId('txn-amount')).toBeVisible();
    await page.locator('label').filter({ hasText: /^Income$/ }).first().click();
    await page.getByTestId('txn-amount').fill('2500');
    await page.getByLabel('Description', { exact: true }).fill('Salary May');
    await page.getByTestId('create-transaction-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Transaction synchronized.', {
      timeout: 15_000,
    });

    await page.getByTestId('txn-add-btn').click();
    await page.locator('label').filter({ hasText: /^Expense$/ }).first().click();
    await page.getByTestId('txn-amount').fill('82,40');
    await page.getByLabel('Description', { exact: true }).fill('Groceries run');
    await page.getByTestId('create-transaction-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Transaction synchronized.', {
      timeout: 15_000,
    });
    await expect(page.locator('[data-testid="txn-item"]', { hasText: 'Groceries run' })).toBeVisible();

    // Create a transaction via API; bump its revision AFTER the edit
    // form opens so the UI save is genuinely stale.
    const probeInfo = await page.evaluate(async () => {
      const csrfRes = await fetch('/api/v1/auth/csrf');
      const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
      const accounts = (await (await fetch('/api/v1/finance/accounts')).json()) as {
        accounts: Array<{ id: string; visibility: string }>;
      };
      const shared = accounts.accounts.find((a) => a.visibility === 'shared')!;
      const created = await fetch('/api/v1/finance/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken, 'Idempotency-Key': 'e2e-conflict-1' },
        body: JSON.stringify({
          accountId: shared.id,
          type: 'expense',
          amountMinor: -1000,
          transactionDate: new Date().toISOString().slice(0, 10),
          description: 'Conflict probe',
        }),
      });
      const txn = (await created.json()) as { id: string; revision: number };
      return { csrfToken, txnId: txn.id, revision: txn.revision };
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
    const conflictRow = page.locator('[data-testid="txn-item"]', { hasText: 'Conflict probe' });
    await expect(conflictRow).toBeVisible({ timeout: 15_000 });
    await conflictRow.getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByRole('dialog', { name: 'Edit transaction' })).toBeVisible();
    await page.evaluate(
      async ({ txnId, revision }: { txnId: string; revision: number }) => {
        const csrfRes = await fetch('/api/v1/auth/csrf');
        const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
        const res = await fetch(`/api/v1/finance/transactions/${txnId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken, 'Idempotency-Key': 'e2e-conflict-bump' },
          body: JSON.stringify({ amountMinor: -1100, expectedRevision: revision }),
        });
        if (!res.ok) throw new Error(`bump failed: ${res.status}`);
      },
      { txnId: probeInfo.txnId, revision: probeInfo.revision },
    );
    await page.getByTestId('txn-edit-save').click();
    // The stale-revision conflict is an async record, but the sheet
    // speaks it through its own slot: the page-level alert would hide
    // behind the drawer overlay (slice A, walker #9).
    await expect(page.getByTestId('transaction-sheet-error')).toContainText('changed since you loaded it', {
      timeout: 15_000,
    });
  });

  let bob: Page;
  await test.step('bob joins; private account invisible by UI and API', async () => {
    // Household/invitations live in the Settings tab now.
    await page.getByTestId('user-menu-btn').click();
    await page.getByTestId('user-menu-settings').click();
    await expect(page.getByTestId('household-panel')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('create-invite-btn').click();
    await expect(page.getByTestId('created-invite-token')).toBeVisible();
    const inviteToken = await extractToken(page, 'created-invite-token');
    await page.getByTestId('domain-link-finance').click();
    await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });

    const bobContext: BrowserContext = await browser.newContext();
    bob = await bobContext.newPage();
    await bob.goto(`/?invite=${inviteToken}`);
    await expect(bob.getByTestId('invite-screen')).toBeVisible();
    await bob.getByTestId('invite-login').fill(MEMBER);
    await bob.getByTestId('invite-password').fill(MEMBER_PW);
    await bob.getByTestId('invite-accept-btn').click();
    await expect(bob.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
    await expect(bob.getByTestId('summary-private')).toContainText('0,00');
    await bob.getByTestId('domain-nav-finance-accounts').click();
    await expect(bob.getByTestId('account-list')).toContainText('Joint checking', { timeout: 15_000 });
    await expect(bob.locator('body')).not.toContainText('Owner secret savings');

    const probe = await bob.evaluate(async (privId: string) => {
      const byId = await fetch(`/api/v1/finance/accounts/${privId}`);
      const filtered = await fetch(`/api/v1/finance/transactions?accountId=${privId}`);
      const filteredBody = (await filtered.json()) as { transactions: unknown[] };
      const list = await (await fetch('/api/v1/finance/transactions?limit=50')).text();
      return { byIdStatus: byId.status, filteredCount: filteredBody.transactions.length, list };
    }, privateId);
    expect(probe.byIdStatus).toBe(404);
    expect(probe.filteredCount).toBe(0);
    expect(probe.list).not.toContain(privateId);
  });

  await test.step('bob shared expense visible to alice', async () => {
    await bob.getByTestId('domain-nav-finance-transactions').click();
    await bob.getByTestId('txn-add-btn').click();
    await bob.getByTestId('txn-amount').fill('3,50');
    await bob.getByLabel('Description', { exact: true }).fill('Bob shared coffee');
    await bob.getByTestId('create-transaction-btn').click();
    await expect(bob.getByTestId('finance-notice')).toContainText('Transaction synchronized.', {
      timeout: 15_000,
    });
    // Alice is on Summary (task 11); the transactions list lives
    // on the Transactions page (task 12).
    await page.getByTestId('domain-nav-finance-transactions').click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.locator('[data-testid="txn-item"]', { hasText: 'Bob shared coffee' }),
    ).toBeVisible({ timeout: 15_000 });
  });

  await test.step('shared->private transfer: bob sees only shared leg', async () => {
    await page.getByTestId('domain-nav-finance-transactions').click();
    await page.getByTestId('txn-add-btn').click();
    await page.locator('label').filter({ hasText: /^Transfer$/ }).first().click();
    await pickSelect(page, 'transfer-from', 'Joint checking (shared)');
    await pickSelect(page, 'transfer-to', 'Owner secret savings (private)');
    await page.getByTestId('transfer-amount').fill('500');
    await page.getByLabel('Description (optional)').fill('Savings move');
    await page.getByTestId('create-transfer-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Transfer recorded.', {
      timeout: 15_000,
    });
    await expect(page.locator('[data-testid="txn-item"]', { hasText: 'Transfer' }).first()).toBeVisible();

    const after = await bob.evaluate(async () => {
      const text = await (await fetch('/api/v1/finance/transactions?limit=50')).text();
      const summary = (await (await fetch('/api/v1/finance/summary')).json()) as {
        privateBalanceMinor: number;
      };
      return { text, summary };
    });
    expect(after.text).not.toContain(privateId);
    expect(after.text).not.toContain('Owner secret savings');
    expect(after.summary.privateBalanceMinor).toBe(0);
  });

  await test.step('M8: bob raw probes — hidden equals missing, single leg is plain expense', async () => {
    // Owner-side capture of the shared->private transfer identifiers.
    const ids = await page.evaluate(async () => {
      const list = (await (await fetch('/api/v1/finance/transactions?limit=50')).json()) as {
        transactions: Array<{
          id: string; description: string; amountMinor: number;
          transferId?: string; counterpartTransactionId?: string;
        }>;
      };
      const leg = list.transactions.find(
        (t) => t.description === 'Savings move' && t.amountMinor === -50000,
      )!;
      return {
        transferId: leg.transferId ?? '',
        sharedLegId: leg.id,
        privateLegId: leg.counterpartTransactionId ?? '',
      };
    });
    expect(ids.transferId, 'owner must see transferId').toBeTruthy();
    expect(ids.privateLegId, 'owner must see counterpart leg').toBeTruthy();

    const probe = await bob.evaluate(
      async ({ privId, transferId, sharedLegId, privateLegId }) => {
        const text = async (r: Response) => ({ status: r.status, body: await r.text() });
        const leg = await text(await fetch(`/api/v1/finance/transactions/${sharedLegId}`));
        const parsed = JSON.parse(leg.body) as { type?: string };
        const transferHidden = await text(await fetch(`/api/v1/finance/transfers/${transferId}`));
        const transferMissing = await text(await fetch(`/api/v1/finance/transfers/no-such-transfer`));
        const legHidden = await text(await fetch(`/api/v1/finance/transactions/${privateLegId}`));
        const legMissing = await text(await fetch(`/api/v1/finance/transactions/no-such-txn`));
        const filterTransfer = await (await fetch('/api/v1/finance/transactions?type=transfer_leg')).text();
        const filterExpense = await (await fetch('/api/v1/finance/transactions?type=expense')).text();
        const csrfRes = await fetch('/api/v1/auth/csrf');
        const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
        const patchShared = await text(
          await fetch(`/api/v1/finance/transactions/${sharedLegId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken, 'Idempotency-Key': 'e2e-bob-patch-leg' },
            body: JSON.stringify({ amountMinor: -1, expectedRevision: 1 }),
          }),
        );
        const voidShared = await text(
          await fetch(`/api/v1/finance/transactions/${sharedLegId}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken, 'Idempotency-Key': 'e2e-bob-void-leg' },
            body: JSON.stringify({ expectedRevision: 1 }),
          }),
        );
        const voidPrivate = await text(
          await fetch(`/api/v1/finance/transactions/${privateLegId}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken, 'Idempotency-Key': 'e2e-bob-void-priv' },
            body: JSON.stringify({ expectedRevision: 1 }),
          }),
        );
        return {
          legStatus: leg.status, legType: parsed.type ?? '', legBody: leg.body,
          transferHidden, transferMissing, legHidden, legMissing,
          filterTransferHasLeg: filterTransfer.includes(sharedLegId),
          filterExpenseHasLeg: filterExpense.includes(sharedLegId),
          patchShared, voidShared, voidPrivate,
          privId,
        };
      },
      { privId: privateId, ...ids },
    );
    expect(probe.legStatus).toBe(200);
    expect(probe.legType).toBe('expense');
    for (const leaked of ['transfer_leg', ids.transferId, ids.privateLegId, privateId, 'Owner secret savings', 'counterpart']) {
      expect(probe.legBody, `bob leg leaked ${leaked}`).not.toContain(leaked);
    }
    expect(probe.transferHidden.status).toBe(404);
    expect(probe.transferHidden).toEqual(probe.transferMissing);
    expect(probe.legHidden.status).toBe(404);
    expect(probe.legHidden).toEqual(probe.legMissing);
    expect(probe.filterTransferHasLeg).toBe(false);
    expect(probe.filterExpenseHasLeg).toBe(true);
    for (const attempt of [probe.patchShared, probe.voidShared]) {
      expect(attempt.status).toBe(409);
      expect(attempt.body).toContain('invalid_state');
      expect(attempt.body).not.toContain(privateId);
      expect(attempt.body).not.toContain(ids.transferId);
    }
    expect(probe.voidPrivate.status).toBe(404);
  });

  await test.step('M8: differential — bob responses unchanged by owner private records', async () => {
    const grab = async (p: Page) =>
      p.evaluate(async () => ({
        summary: await (await fetch('/api/v1/finance/summary')).text(),
        accounts: await (await fetch('/api/v1/finance/accounts?archived=true')).text(),
        payees: await (await fetch('/api/v1/finance/payees')).text(),
        txns: await (await fetch('/api/v1/finance/transactions?limit=200')).text(),
      }));
    const before = await grab(bob);
    const created = await page.evaluate(async (privId: string) => {
      const csrfRes = await fetch('/api/v1/auth/csrf');
      const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
      const payeeRes = await fetch('/api/v1/finance/payees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ name: 'E2E secret payee', scope: 'private' }),
      });
      const payee = (await payeeRes.json()) as { id: string };
      const txnRes = await fetch('/api/v1/finance/transactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'e2e-m8-secret-1',
        },
        body: JSON.stringify({
          accountId: privId, type: 'expense', amountMinor: -31337,
          transactionDate: '2026-05-11', description: 'e2e secret spend', payeeId: payee.id,
        }),
      });
      return { payeeStatus: payeeRes.status, txnStatus: txnRes.status };
    }, privateId);
    expect(created.payeeStatus).toBe(201);
    expect(created.txnStatus).toBe(201);
    const after = await grab(bob);
    expect(after).toEqual(before);
  });

  await test.step('M8: private->shared and private->private projections', async () => {
    const ps = await page.evaluate(async (privId: string) => {
      const csrfRes = await fetch('/api/v1/auth/csrf');
      const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
      const accounts = (await (await fetch('/api/v1/finance/accounts')).json()) as {
        accounts: Array<{ id: string; visibility: string }>;
      };
      const sharedId = accounts.accounts.find((a) => a.visibility === 'shared')!.id;
      const res = await fetch('/api/v1/finance/transfers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'e2e-m8-ps',
        },
        body: JSON.stringify({
          fromAccountId: privId, toAccountId: sharedId, amountMinor: 700,
          transactionDate: '2026-05-12', description: 'Top-up move',
        }),
      });
      const tr = (await res.json()) as {
        id: string;
        fromTransaction?: { id: string };
        toTransaction?: { id: string };
      };
      return {
        status: res.status, transferId: tr.id,
        fromLegId: tr.fromTransaction?.id ?? '', toLegId: tr.toTransaction?.id ?? '',
        sharedId,
      };
    }, privateId);
    expect(ps.status).toBe(201);

    const bobLeg = await bob.evaluate(
      async ({ privId, fromLegId, toLegId }) => {
        const res = await fetch(`/api/v1/finance/transactions/${toLegId}`);
        const body = await res.text();
        const parsed = JSON.parse(body) as { type?: string };
        const privDetail = await fetch(`/api/v1/finance/transactions/${fromLegId}`);
        return { status: res.status, type: parsed.type ?? '', body, privStatus: privDetail.status, privId };
      },
      { privId: privateId, transferId: ps.transferId, fromLegId: ps.fromLegId, toLegId: ps.toLegId },
    );
    expect(bobLeg.status).toBe(200);
    expect(bobLeg.type).toBe('income');
    expect(bobLeg.privStatus).toBe(404);
    for (const leaked of ['transfer_leg', ps.transferId, ps.fromLegId, privateId, 'Owner secret savings', 'counterpart']) {
      expect(bobLeg.body, `bob income leg leaked ${leaked}`).not.toContain(leaked);
    }

    const pp = await page.evaluate(async (privId: string) => {
      const csrfRes = await fetch('/api/v1/auth/csrf');
      const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
      const acctRes = await fetch('/api/v1/finance/accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'e2e-m8-priv2',
        },
        body: JSON.stringify({ name: 'Owner second secret', type: 'cash', visibility: 'private' }),
      });
      const acct = (await acctRes.json()) as { id: string };
      const res = await fetch('/api/v1/finance/transfers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'e2e-m8-pp',
        },
        body: JSON.stringify({
          fromAccountId: privId, toAccountId: acct.id, amountMinor: 111,
          transactionDate: '2026-05-13', description: 'hidden move',
        }),
      });
      const tr = (await res.json()) as {
        id: string;
        fromTransaction?: { id: string };
        toTransaction?: { id: string };
      };
      return {
        acctId: acct.id, transferId: tr.id,
        fromLegId: tr.fromTransaction?.id ?? '', toLegId: tr.toTransaction?.id ?? '',
      };
    }, privateId);

    const bobPP = await bob.evaluate(
      async ({ fromLegId, toLegId, transferId, acctId }) => {
        const s = async (u: string) => (await fetch(u)).status;
        const list = await (await fetch('/api/v1/finance/transactions?limit=200')).text();
        return {
          fromStatus: await s(`/api/v1/finance/transactions/${fromLegId}`),
          toStatus: await s(`/api/v1/finance/transactions/${toLegId}`),
          transferStatus: await s(`/api/v1/finance/transfers/${transferId}`),
          listLeaks: [fromLegId, toLegId, transferId, acctId].some((x) => list.includes(x)),
        };
      },
      { fromLegId: pp.fromLegId, toLegId: pp.toLegId, transferId: pp.transferId, acctId: pp.acctId },
    );
    expect(bobPP.fromStatus).toBe(404);
    expect(bobPP.toStatus).toBe(404);
    expect(bobPP.transferStatus).toBe(404);
    expect(bobPP.listLeaks).toBe(false);
  });

  await test.step('archive flow', async () => {
    await page.getByTestId('domain-nav-finance-accounts').click();
    await page.getByTestId('new-account-btn').click();
    await page.getByLabel('Account name').fill('Old cash tin');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Account created.', { timeout: 15_000 });
    const oldRow = page.locator('[data-testid="account-item"]', { hasText: 'Old cash tin' });
    await expect(oldRow).toBeVisible({ timeout: 15_000 });
    await oldRow.getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByTestId('finance-notice')).toContainText('Account archived.', {
      timeout: 15_000,
    });
    await expect(
      page.locator('[data-testid="account-item"]', { hasText: 'Old cash tin' }),
    ).toContainText('Archived');
  });

  await test.step('category rename, re-kind, archive and unarchive', async () => {
    await page.getByTestId('domain-nav-finance-settings').click();
    await page.getByLabel('New category').fill('Temporary cat');
    await page.getByRole('button', { name: 'Add category' }).click();
    await expect(page.getByTestId('finance-notice')).toContainText('Category created.', { timeout: 15_000 });
    const row = page.locator('[data-testid="category-item"]', { hasText: 'Temporary cat' });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByTestId('edit-category-name')).toBeVisible();
    await page.getByTestId('edit-category-name').fill('Renamed cat');
    await pickSelect(page, 'edit-category-kind', 'Both');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('finance-notice')).toContainText('Category updated.', { timeout: 15_000 });
    const renamed = page.locator('[data-testid="category-item"]', { hasText: 'Renamed cat' });
    await expect(renamed).toContainText('both');
    await renamed.getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByTestId('finance-notice')).toContainText('Category archived.', { timeout: 15_000 });
    await expect(renamed).toContainText('Archived');
    await renamed.getByRole('button', { name: 'Unarchive' }).click();
    await expect(page.getByTestId('finance-notice')).toContainText('Category unarchived.', { timeout: 15_000 });
    // Server confirms the unarchive immediately; the persisted
    // collection merge (archivedAt string -> absent) may lag.
    const serverCat = await page.evaluate(async () => {
      const cats = (await (await fetch('/api/v1/finance/categories')).json()) as {
        categories: Array<{ name: string; archivedAt?: string | null }>;
      };
      return cats.categories.find((c) => c.name === 'Renamed cat');
    });
    expect(serverCat?.archivedAt ?? null).toBeNull();
    await expect(renamed).not.toContainText('Archived', { timeout: 20_000 });
    // Delete: available once archived (this category is unused).
    await renamed.getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByTestId('finance-notice')).toContainText('Category archived.', { timeout: 15_000 });
    await expect(renamed).toContainText('Archived');
    await renamed.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByTestId('finance-notice')).toContainText('Category deleted.', { timeout: 15_000 });
    await expect(page.locator('[data-testid="category-item"]', { hasText: 'Renamed cat' })).toHaveCount(0);
  });

  await test.step('settings tab shows sync status', async () => {
    await page.getByTestId('user-menu-btn').click();
    await page.getByTestId('user-menu-settings').click();
    await expect(page.getByTestId('settings-panel')).toBeVisible();
    await expect(page.getByTestId('settings-pending')).toContainText('0 queued', { timeout: 15_000 });
    // Theme switch: Dark applies immediately (persisted by Mantine's
    // localStorage manager); back to Auto for the rest of the run.
    await page.getByTestId('theme-switch').locator('label', { hasText: 'Dark' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'dark');
    await page.getByTestId('theme-switch').locator('label', { hasText: 'Auto' }).click();
    await page.getByTestId('domain-link-finance').click();
    await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
  });

  await test.step('logout + re-login isolation for bob', async () => {
    await logoutUI(bob);
    await bob.goto('/');
    await expect(bob.getByTestId('login-screen')).toBeVisible({ timeout: 15_000 });
    await bob.getByTestId('login-name').fill(MEMBER);
    await bob.getByTestId('login-password').fill(MEMBER_PW);
    await bob.getByTestId('login-btn').click();
    await expect(bob.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
    await expect(bob.locator('body')).not.toContainText('Owner secret savings');
    await expect(bob.getByTestId('summary-private')).toContainText('0,00');
  });
});
