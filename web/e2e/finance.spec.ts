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
  await expect(page.getByTestId('household-panel')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('finance-online-note')).toBeVisible({ timeout: 15_000 });
}

async function logoutUI(page: Page) {
  await page.getByTestId('logout-btn').click();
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

    await page.getByLabel('Account name').fill('Joint checking');
    await page.getByLabel(/Opening balance/).fill('1000');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Account created.', { timeout: 15_000 });
    await expect(page.getByTestId('account-list')).toContainText('Joint checking', { timeout: 15_000 });
    await expect(page.getByTestId('account-list')).toContainText('1.000,00');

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
    await page.locator('label').filter({ hasText: /^Income$/ }).first().click();
    await page.getByTestId('txn-amount').fill('2500');
    await page.getByLabel('Description', { exact: true }).fill('Salary May');
    await page.getByTestId('create-transaction-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Transaction saved.', {
      timeout: 15_000,
    });

    await page.locator('label').filter({ hasText: /^Expense$/ }).first().click();
    await page.getByTestId('txn-amount').fill('82,40');
    await page.getByLabel('Description', { exact: true }).fill('Groceries run');
    await page.getByTestId('create-transaction-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Transaction saved.', {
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
          transactionDate: '2026-05-10',
          description: 'Conflict probe',
        }),
      });
      const txn = (await created.json()) as { id: string; revision: number };
      return { csrfToken, txnId: txn.id, revision: txn.revision };
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('household-panel')).toBeVisible({ timeout: 15_000 });
    const conflictRow = page.locator('[data-testid="txn-item"]', { hasText: 'Conflict probe' });
    await expect(conflictRow).toBeVisible({ timeout: 15_000 });
    await conflictRow.getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByTestId('txn-edit-form')).toBeVisible();
    await page.evaluate(
      async ({ txnId, revision }: { txnId: string; revision: number }) => {
        const csrfRes = await fetch('/api/v1/auth/csrf');
        const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
        const res = await fetch(`/api/v1/finance/transactions/${txnId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
          body: JSON.stringify({ amountMinor: -1100, expectedRevision: revision }),
        });
        if (!res.ok) throw new Error(`bump failed: ${res.status}`);
      },
      { txnId: probeInfo.txnId, revision: probeInfo.revision },
    );
    await page.getByTestId('txn-edit-save').click();
    await expect(page.getByTestId('finance-error')).toContainText('changed since you loaded it', {
      timeout: 15_000,
    });
  });

  let bob: Page;
  await test.step('bob joins; private account invisible by UI and API', async () => {
    await page.getByTestId('create-invite-btn').click();
    await expect(page.getByTestId('created-invite-token')).toBeVisible();
    const inviteToken = await extractToken(page, 'created-invite-token');

    const bobContext: BrowserContext = await browser.newContext();
    bob = await bobContext.newPage();
    await bob.goto(`/?invite=${inviteToken}`);
    await expect(bob.getByTestId('invite-screen')).toBeVisible();
    await bob.getByTestId('invite-login').fill(MEMBER);
    await bob.getByTestId('invite-password').fill(MEMBER_PW);
    await bob.getByTestId('invite-accept-btn').click();
    await expect(bob.getByTestId('household-panel')).toBeVisible({ timeout: 15_000 });
    await expect(bob.getByTestId('finance-online-note')).toBeVisible({ timeout: 15_000 });

    await expect(bob.getByTestId('account-list')).toContainText('Joint checking', { timeout: 15_000 });
    await expect(bob.locator('body')).not.toContainText('Owner secret savings');
    await expect(bob.getByTestId('summary-private')).toContainText('0,00');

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
    await bob.getByTestId('txn-amount').fill('3,50');
    await bob.getByLabel('Description', { exact: true }).fill('Bob shared coffee');
    await bob.getByTestId('create-transaction-btn').click();
    await expect(bob.getByTestId('finance-notice')).toContainText('Transaction saved.', {
      timeout: 15_000,
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.locator('[data-testid="txn-item"]', { hasText: 'Bob shared coffee' }),
    ).toBeVisible({ timeout: 15_000 });
  });

  await test.step('shared->private transfer: bob sees only shared leg', async () => {
    await pickSelect(page, 'transfer-from', 'Joint checking (shared)');
    await pickSelect(page, 'transfer-to', 'Owner secret savings (private)');
    await page.getByTestId('transfer-amount').fill('500');
    await page.getByLabel('Description').nth(1).fill('Savings move');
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

  await test.step('archive flow', async () => {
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

  await test.step('logout + re-login isolation for bob', async () => {
    await logoutUI(bob);
    await bob.goto('/');
    await expect(bob.getByTestId('login-screen')).toBeVisible({ timeout: 15_000 });
    await bob.getByTestId('login-name').fill(MEMBER);
    await bob.getByTestId('login-password').fill(MEMBER_PW);
    await bob.getByTestId('login-btn').click();
    await expect(bob.getByTestId('household-panel')).toBeVisible({ timeout: 15_000 });
    await expect(bob.locator('body')).not.toContainText('Owner secret savings');
    await expect(bob.getByTestId('summary-private')).toContainText('0,00');
  });
});
