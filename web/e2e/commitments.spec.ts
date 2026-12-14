import { expect, test, type Page } from '@playwright/test';

/**
 * M12 commitments browser evidence. Runs against the Go binary
 * serving the production build with a REAL database (see
 * e2e/run-commitments-e2e.sh). Covers: recurring + variable
 * commitments, installment plan with per-installment account/
 * amount/date overrides, forecast horizons with incomplete
 * labelling, estimate entry, explicit transaction linking without
 * double counting, M11 credit statements in the unified forecast,
 * unassigned obligations, historical preservation across schedule
 * edits, and a 390px mobile layout check. Synthetic data only.
 */
const OWNER = 'owner1';
const OWNER_PW = 'owner-password-123';

function isoLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function plusDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d;
}

/** es-ES integer-minor formatter mirroring web/src/finance/money.ts. */
function fmtMinor(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const digits = String(Math.abs(minor)).padStart(3, '0');
  const grouped = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${grouped},${digits.slice(-2)} €`;
}

async function loginUI(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await page.getByTestId('login-name').fill(OWNER);
  await page.getByTestId('login-password').fill(OWNER_PW);
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
}

async function pickSelect(page: Page, testId: string, option: string) {
  await page.getByTestId(testId).click();
  await page.getByRole('option', { name: option, exact: true }).click();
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


async function gotoCommitments(page: Page) {
  await page.goto('/finance/commitments');
  await expect(page.getByTestId('commitments-page')).toBeVisible({ timeout: 15_000 });
}

interface OccurrenceRow {
  id: string;
  sequenceNo: number;
  status: string;
  effectiveDueDate: string;
  expectedAmountMinor?: number;
  paymentAccountId?: string;
  revision: number;
}

test('commitments: recurring, installments, forecast, reconciliation, credit integration', async ({ page }) => {
  test.setTimeout(300_000);
  const today = new Date();
  const dPlus = (n: number) => isoLocal(plusDays(today, n));
  const wd = today.getDay();
  const weekdayToday = wd !== 0 && wd !== 6;

  let jointId = '';
  let secondaryId = '';
  let paypalId = '';
  let internetId = '';
  let internetOcc1Before: OccurrenceRow | null = null;

  await test.step('create two funding accounts via UI', async () => {
    await loginUI(page);
    await page.getByTestId('domain-nav-finance-accounts').click();
    await expect(page.getByTestId('finance-panel')).toBeVisible();

    await page.getByTestId('new-account-btn').click();
    await page.getByLabel('Account name').fill('Joint checking');
    await page.getByLabel(/Opening balance/).fill('2000');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Account created.', { timeout: 15_000 });

    await page.getByTestId('new-account-btn').click();
    await page.getByLabel('Account name').fill('Secondary bank');
    await page.getByLabel(/Opening balance/).fill('500');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Account created.', { timeout: 15_000 });

    const accounts = await api(page, 'GET', '/api/v1/finance/accounts');
    const list = (accounts.json as { accounts: Array<{ id: string; name: string }> }).accounts;
    jointId = list.find((a) => a.name === 'Joint checking')!.id;
    secondaryId = list.find((a) => a.name === 'Secondary bank')!.id;
    expect(jointId).toBeTruthy();
    expect(secondaryId).toBeTruthy();
  });

  await test.step('create recurring internet payment via UI (keep-date policy)', async () => {
    await page.getByTestId('domain-nav-finance-commitments').click();
    await expect(page.getByTestId('commitments-page')).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('new-recurring-btn').click();
    await expect(page.getByRole('dialog', { name: 'New recurring payment' })).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('commitment-name-input').fill('Internet');
    await page.getByTestId('commitment-amount-input').fill('50');
    await page.getByTestId('commitment-first-due').fill(dPlus(5));
    await pickSelect(page, 'commitment-account-select', 'Joint checking');
    await page.getByTestId('commitment-save-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Commitment saved.', { timeout: 15_000 });
    await expect(page.getByTestId('commitment-row').filter({ hasText: 'Internet' })).toBeVisible({ timeout: 15_000 });

    const cs = await api(page, 'GET', '/api/v1/finance/commitments');
    const list = (cs.json as { commitments: Array<{ id: string; name: string }> }).commitments;
    internetId = list.find((c) => c.name === 'Internet')!.id;
    expect(internetId).toBeTruthy();
  });

  await test.step('create variable electricity bill via API (next-working-day policy)', async () => {
    const res = await api(
      page,
      'POST',
      '/api/v1/finance/commitments',
      {
        kind: 'recurring',
        name: 'Electricity estimate',
        visibility: 'shared',
        defaultPaymentAccountId: jointId,
        amountMode: 'variable',
        frequency: 'monthly',
        firstDueDate: dPlus(6),
        weekendPolicy: 'next_working_day',
      },
      'e2e-electricity-var',
    );
    expect(res.status, JSON.stringify(res.json)).toBe(201);
  });

  await test.step('create PayPal installment plan via UI', async () => {
    await gotoCommitments(page);

    await page.getByTestId('new-installment-btn').click();
    await expect(page.getByRole('dialog', { name: 'New installment plan' })).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('commitment-name-input').fill('PayPal Pay in 3');
    await page.getByTestId('commitment-amount-input').fill('30');
    await page.getByTestId('commitment-total-input').fill('3');
    await page.getByTestId('commitment-first-due').fill(dPlus(7));
    await pickSelect(page, 'commitment-account-select', 'Joint checking');
    await page.getByTestId('commitment-save-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Commitment saved.', { timeout: 15_000 });

    const cs = await api(page, 'GET', '/api/v1/finance/commitments');
    const list = (cs.json as { commitments: Array<{ id: string; name: string }> }).commitments;
    paypalId = list.find((c) => c.name === 'PayPal Pay in 3')!.id;
    expect(paypalId).toBeTruthy();
  });

  await test.step('override installment 2: other account, amount and date', async () => {
    const occs = await api(page, 'GET', `/api/v1/finance/commitment-occurrences?commitmentId=${paypalId}`);
    const rows = (occs.json as { occurrences: OccurrenceRow[] }).occurrences;
    expect(rows.length).toBe(3);
    const second = rows.find((o) => o.sequenceNo === 2)!;
    const patched = await api(
      page,
      'PATCH',
      `/api/v1/finance/commitment-occurrences/${second.id}`,
      {
        expectedDateOverride: dPlus(9),
        expectedAmountMinor: 3300,
        paymentAccountId: secondaryId,
        expectedRevision: second.revision,
      },
    );
    expect(patched.status, JSON.stringify(patched.json)).toBe(200);
    const after = patched.json as OccurrenceRow & { paymentAccountId?: string };
    expect(after.effectiveDueDate).toBe(dPlus(9));
    expect(after.expectedAmountMinor).toBe(3300);

    const first = rows.find((o) => o.sequenceNo === 1)!;
    expect(first.expectedAmountMinor).toBe(3000);
  });

  await test.step('forecast is incomplete while electricity amount is unknown; estimate completes it', async () => {
    await gotoCommitments(page);

    // 30-day horizon: only the first (unknown) electricity occurrence
    // falls inside it, so estimating that one completes the projection.
    await page.getByTestId('forecast-horizon').getByText('Next 30 days').click();
    await expect(page.getByTestId('forecast-incomplete')).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('upcoming-list').locator('[data-testid="forecast-item"]', { hasText: 'Electricity estimate' }).first().click();
    await expect(page.getByRole('dialog', { name: /Electricity estimate/ })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('occ-expected')).toContainText('Amount not estimated yet');
    await page.getByTestId('occ-amount-input').fill('90');
    await page.getByTestId('occurrence-save-btn').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Payment updated.', { timeout: 15_000 });

    await expect(page.getByTestId('forecast-incomplete')).toBeHidden({ timeout: 15_000 });

    // UI headline matches the server projection exactly.
    const fc = await api(page, 'GET', `/api/v1/finance/forecast?from=${isoLocal(today)}&to=${dPlus(30)}`);
    expect(fc.status).toBe(200);
    const available = (fc.json as { availableMinor: number }).availableMinor;
    await expect(page.getByTestId('available-amount')).toContainText(fmtMinor(available), { timeout: 15_000 });
  });

  await test.step('record actual internet bill and link it explicitly (no double count)', async () => {
    // Snapshot the paid-state baseline for the history check below.
    const occs = await api(page, 'GET', `/api/v1/finance/commitment-occurrences?commitmentId=${internetId}`);
    internetOcc1Before = (occs.json as { occurrences: OccurrenceRow[] }).occurrences.find((o) => o.sequenceNo === 1) ?? null;
    expect(internetOcc1Before).toBeTruthy();

    const bill = await api(
      page,
      'POST',
      '/api/v1/finance/transactions',
      { accountId: jointId, type: 'expense', amountMinor: -5150, transactionDate: dPlus(5), description: 'Internet bill' },
      'e2e-internet-bill',
    );
    expect(bill.status).toBe(201);

    await gotoCommitments(page);
    await page.getByTestId('forecast-horizon').getByText('Next 90 days').click();

    await page.getByTestId('upcoming-list').locator('[data-testid="forecast-item"]', { hasText: 'Internet' }).first().click();
    await expect(page.getByRole('dialog', { name: /Internet/ })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('occ-suggestion').first()).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('occ-suggestion').first().getByRole('button', { name: 'Link actual transaction' }).click();
    await page.getByTestId('occ-link-confirm').click();
    await expect(page.getByTestId('finance-notice')).toContainText('Transaction linked.', { timeout: 15_000 });

    // Balance moved once (the expense); the reservation is gone.
    const accounts = await api(page, 'GET', '/api/v1/finance/accounts');
    const list = (accounts.json as { accounts: Array<{ id: string; balanceMinor: number }> }).accounts;
    expect(list.find((a) => a.id === jointId)!.balanceMinor).toBe(200000 - 5150);

    const occs2 = await api(page, 'GET', `/api/v1/finance/commitment-occurrences?commitmentId=${internetId}`);
    const rows2 = (occs2.json as { occurrences: OccurrenceRow[] }).occurrences;
    const first = rows2.find((o) => o.sequenceNo === 1)!;
    expect(first.status).toBe('paid');
    internetOcc1Before = first;
  });

  await test.step('history survives a later schedule/policy edit', async () => {
    const cs = await api(page, 'GET', `/api/v1/finance/commitments/${internetId}`);
    const cur = cs.json as { revision: number; weekendPolicy: string };
    const flipped = cur.weekendPolicy === 'keep' ? 'next_working_day' : 'keep';
    const patched = await api(
      page,
      'PATCH',
      `/api/v1/finance/commitments/${internetId}`,
      { weekendPolicy: flipped, expectedRevision: cur.revision },
    );
    expect(patched.status, JSON.stringify(patched.json)).toBe(200);

    const occs = await api(page, 'GET', `/api/v1/finance/commitment-occurrences?commitmentId=${internetId}`);
    const first = (occs.json as { occurrences: OccurrenceRow[] }).occurrences.find((o) => o.sequenceNo === 1)!;
    expect(first.status).toBe('paid');
    expect(first.effectiveDueDate).toBe(internetOcc1Before!.effectiveDueDate);
  });

  await test.step('M11 credit statement appears in the unified forecast', async () => {
    if (!weekdayToday) {
      // Statement generation needs an elapsed effective close; on a
      // weekend the closing fixture would land next Monday. The Go
      // suite covers the integration deterministically.
      test.info().annotations.push({ type: 'note', description: 'credit fixture skipped on weekend' });
      return;
    }
    const card = await api(
      page,
      'POST',
      '/api/v1/finance/accounts',
      {
        name: 'Forecast card',
        type: 'credit',
        visibility: 'shared',
        creditLimitMinor: 100000,
        paymentAccountId: jointId,
        closingDay: today.getDate(),
        paymentDelayDays: 2,
        autoSettle: false,
      },
      'e2e-forecast-card',
    );
    expect(card.status, JSON.stringify(card.json)).toBe(201);
    const cardId = (card.json as { id: string }).id;
    const buy = await api(
      page,
      'POST',
      '/api/v1/finance/transactions',
      { accountId: cardId, type: 'expense', amountMinor: -2000, transactionDate: isoLocal(today), description: 'Forecast purchase' },
      'e2e-forecast-purchase',
    );
    expect(buy.status).toBe(201);

    const fc = await api(page, 'GET', `/api/v1/finance/forecast?from=${isoLocal(today)}&to=${dPlus(90)}`);
    const items = (fc.json as { items: Array<{ kind: string; amountMinor?: number }> }).items;
    const stmts = items.filter((i) => i.kind === 'credit_statement');
    expect(stmts.length).toBe(1);
    expect(stmts[0].amountMinor).toBe(2000);
  });

  await test.step('unassigned obligation is flagged, never deducted silently', async () => {
    const res = await api(
      page,
      'POST',
      '/api/v1/finance/commitments',
      {
        kind: 'recurring',
        name: 'Unassigned bill',
        visibility: 'shared',
        amountMode: 'fixed',
        defaultAmountMinor: 1000,
        frequency: 'monthly',
        firstDueDate: dPlus(3),
        weekendPolicy: 'keep',
      },
      'e2e-unassigned',
    );
    expect(res.status, JSON.stringify(res.json)).toBe(201);

    await gotoCommitments(page);
    await page.getByTestId('forecast-horizon').getByText('Next 90 days').click();
    await expect(page.getByTestId('forecast-incomplete')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('forecast-unassigned')).toContainText('Unassigned bill', { timeout: 15_000 });
  });

  await test.step('summary page shows available-to-spend; mobile 390px layout', async () => {
    await page.goto('/finance/summary');
    await expect(page.getByTestId('summary-available-card')).toBeVisible({ timeout: 15_000 });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/finance/commitments');
    await expect(page.getByTestId('commitments-page')).toBeVisible({ timeout: 15_000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
  });
});
