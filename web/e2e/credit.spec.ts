import { expect, test, type Page } from '@playwright/test';

/**
 * M11 credit-account browser evidence. Runs against the Go binary
 * serving the production build with a REAL database (see
 * e2e/run-credit-e2e.sh). Covers: create a credit account with
 * closing day + payment delay, card purchases, statement
 * generation, cutoff extension to a carried-forward transaction,
 * coverage display, pay-in-full settlement as an internal transfer
 * (expense counted once), duplicate-reconcile immunity, and the
 * insufficient-funds -> retry path. Synthetic data only.
 *
 * Date note: the billing cycle is anchored to the real clock. The
 * closing day is today's day-of-month (a weekday effective close
 * today) with a 2-day payment delay, so generation happens today
 * while settlement is driven by the explicit pay-now action.
 */
const OWNER = 'owner1';
const OWNER_PW = 'owner-password-123';

function isoLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function loginUI(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await page.getByTestId('login-name').fill(OWNER);
  await page.getByTestId('login-password').fill(OWNER_PW);
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
}

async function pickSelect(page: Page, testId: string, option: string | RegExp) {
  await page.getByTestId(testId).click();
  if (typeof option === 'string') {
    await page.getByRole('option', { name: option, exact: true }).click();
  } else {
    await page.getByRole('option', { name: option }).click();
  }
}

async function api(page: Page, method: string, path: string, body?: unknown, idemKey?: string) {
  return page.evaluate(
    async ({ method, path, body, idemKey }) => {
      const csrf =
        method === 'GET' ? '' : ((await (await fetch('/api/v1/auth/csrf')).json()) as { csrfToken: string }).csrfToken;
      const res = await fetch(path, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
          ...(idemKey ? { 'Idempotency-Key': idemKey } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* keep null */
      }
      return { status: res.status, json };
    },
    { method, path, body, idemKey },
  );
}

test('credit account: statement, cutoff, settlement, insufficient funds', async ({ page }) => {
  test.setTimeout(300_000);
  const today = new Date();
  const wd = today.getDay();
  test.skip(wd === 0 || wd === 6, 'closing-day fixture needs a weekday today');
  const todayStr = isoLocal(today);
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const tomorrowStr = isoLocal(tomorrow);
  const closingDay = String(today.getDate());

  let cardId = '';
  let payId = '';

  await test.step('owner creates checking + credit account via UI', async () => {
    await loginUI(page);
    await page.getByTestId('domain-nav-finance-accounts').click();
    await expect(page.getByTestId('finance-panel')).toBeVisible();

    await page.getByTestId('new-account-btn').click();
    await page.getByLabel('Account name').fill('Joint checking');
    await page.getByLabel(/Opening balance/).fill('2000');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Account created.', { timeout: 15_000 });

    await page.getByTestId('new-account-btn').click();
    await page.getByLabel('Account name').fill('My card');
    await pickSelect(page, 'account-type', 'Credit card');
    await expect(page.getByTestId('credit-limit')).toBeVisible();
    await pickSelect(page, 'credit-payment-account', 'Joint checking');
    await pickSelect(page, 'credit-closing-day', closingDay);
    await page.getByTestId('credit-payment-delay').fill('2');
    await page.getByTestId('credit-limit').fill('1000');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Account created.', { timeout: 15_000 });
    await expect(page.getByTestId('account-list')).toContainText('My card');

    const accounts = await api(page, 'GET', '/api/v1/finance/accounts');
    const list = (accounts.json as { accounts: Array<{ id: string; name: string; type: string }> }).accounts;
    cardId = list.find((a) => a.name === 'My card')!.id;
    payId = list.find((a) => a.name === 'Joint checking')!.id;
    expect(cardId).toBeTruthy();
    expect(payId).toBeTruthy();
  });

  await test.step('seed card purchases (today + carried-forward tomorrow)', async () => {
    for (const [key, date, desc, amount] of [
      ['e2e-card-buy-1', todayStr, 'Groceries run', -8000],
      ['e2e-card-buy-2', tomorrowStr, 'Train ticket', -5000],
    ] as const) {
      const res = await api(
        page,
        'POST',
        '/api/v1/finance/transactions',
        { accountId: cardId, type: 'expense', amountMinor: amount, transactionDate: date, description: desc },
        key,
      );
      expect(res.status, `${key}: ${JSON.stringify(res.json)}`).toBe(201);
    }
  });

  await test.step('statement generates; cutoff extends to tomorrow purchase (mobile)', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('account-details-btn').click();
    await expect(page.getByTestId('credit-panel')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('credit-outstanding')).toContainText('130,00');
    await expect(page.getByTestId('credit-available')).toContainText('870,00');
    await expect(page.getByTestId('credit-statement-row').first()).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('credit-statement-view').first().click();
    await expect(page.getByRole('dialog', { name: 'Statement' })).toBeVisible({ timeout: 15_000 });
    // The cycle closed today at account creation (before the seed
    // purchases existed), so both purchases start out carried
    // forward; extending the cutoff pulls them into this statement.
    await expect(page.getByTestId('statement-due')).toContainText('0,00');
    await expect(page.getByRole('dialog', { name: 'Statement' })).toContainText('Train ticket');

    await pickSelect(page, 'cutoff-select', new RegExp(`Train ticket`));
    await expect(page.getByTestId('cutoff-preview')).toContainText('0,00');
    await expect(page.getByTestId('cutoff-preview')).toContainText('130,00');
    await page.getByTestId('cutoff-change-btn').click();
    await page.getByTestId('cutoff-confirm-btn').click();
    await expect(page.getByTestId('statement-due')).toContainText('130,00', { timeout: 15_000 });
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  await test.step('coverage shows linked balance; pay in full settles as transfer', async () => {
    await expect(page.getByTestId('statement-coverage')).toContainText('2.000,00');
    await expect(page.getByTestId('statement-coverage')).toContainText('Fully covered');
    await page.getByTestId('statement-settle-btn').click();
    await expect(page.getByTestId('statement-status')).toContainText('Paid', { timeout: 15_000 });
    await page.keyboard.press('Escape');

    const accounts = await api(page, 'GET', '/api/v1/finance/accounts');
    const list = (accounts.json as { accounts: Array<{ id: string; balanceMinor: number }> }).accounts;
    const pay = list.find((a) => a.id === payId)!;
    const card = list.find((a) => a.id === cardId)!;
    expect(pay.balanceMinor).toBe(200000 - 13000);
    expect(card.balanceMinor).toBe(0);

    const txns = await api(page, 'GET', `/api/v1/finance/transactions?accountId=${payId}&type=transfer_leg&limit=50`);
    const legs = (txns.json as { transactions: unknown[] }).transactions;
    expect(legs.length).toBe(1);

    // Expense counted once: purchases only, settlement is a transfer.
    const summary = await api(page, 'GET', '/api/v1/finance/summary');
    const sum = summary.json as { expenseMinor: number; incomeMinor: number };
    expect(sum.expenseMinor).toBe(13000);

    // Duplicate reconciliation cannot create a second transfer.
    const rec1 = await api(page, 'POST', '/api/v1/finance/credit/reconcile', {});
    expect(rec1.status).toBe(200);
    const rec2 = await api(page, 'POST', '/api/v1/finance/credit/reconcile', {});
    expect(rec2.status).toBe(200);
    const txns2 = await api(page, 'GET', `/api/v1/finance/transactions?accountId=${payId}&type=transfer_leg&limit=50`);
    expect((txns2.json as { transactions: unknown[] }).transactions.length).toBe(1);
  });

  await test.step('second card: insufficient funds blocks, top-up + retry pays', async () => {
    const created = await api(
      page,
      'POST',
      '/api/v1/finance/accounts',
      {
        name: 'Second card',
        type: 'credit',
        visibility: 'shared',
        creditLimitMinor: 500000,
        paymentAccountId: payId,
        closingDay: Number(closingDay),
        paymentDelayDays: 2,
        autoSettle: true,
      },
      'e2e-card2',
    );
    expect(created.status).toBe(201);
    const card2Id = (created.json as { id: string }).id;
    const buy = await api(
      page,
      'POST',
      '/api/v1/finance/transactions',
      { accountId: card2Id, type: 'expense', amountMinor: -999900, transactionDate: todayStr, description: 'Huge purchase' },
      'e2e-card2-buy',
    );
    expect(buy.status).toBe(201);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('domain-nav-finance-accounts').click();
    await page.getByTestId('account-details-btn').nth(1).click();
    await expect(page.getByTestId('credit-panel')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('credit-statement-view').first().click();
    await expect(page.getByRole('dialog', { name: 'Statement' })).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('statement-settle-btn').click();
    await expect(page.getByTestId('finance-error')).toContainText('short by', { timeout: 15_000 });
    await expect(page.getByTestId('statement-status')).toContainText('Needs attention', { timeout: 15_000 });

    const topup = await api(
      page,
      'POST',
      '/api/v1/finance/transactions',
      { accountId: payId, type: 'income', amountMinor: 900000, transactionDate: todayStr, description: 'Top-up income' },
      'e2e-topup',
    );
    expect(topup.status).toBe(201);
    await page.getByTestId('statement-settle-btn').click();
    await expect(page.getByTestId('statement-status')).toContainText('Paid', { timeout: 15_000 });
  });
});
