import { expect, test, type Page } from '@playwright/test';

/**
 * M10.9 Health dashboard browser evidence. Runs against the Go
 * binary serving the production build with a REAL database
 * provisioned by CLI bootstrap (see e2e/run-health-e2e.sh).
 * All weigh-ins are synthetic fixtures ingested through the real
 * pairing + device-credential ingestion API — never personal data.
 * The pairing token and device credential live only in this test's
 * memory. The spec asserts the dashboard/detail views never render
 * the credential, owner scope, device slot, raw provenance ids or
 * event ids (the pairing token itself is shown once, transiently,
 * by the pre-existing device panel — the spec hides it first).
 */

const OWNER = 'owner1';
const OWNER_PW = 'owner-password-123';
const DEVICE_SLOT = '3f2a1b0c-9d8e-4f5a-9b8c-7d6e5f4a3b2c';

async function loginUI(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await page.getByTestId('login-name').fill(OWNER);
  await page.getByTestId('login-password').fill(OWNER_PW);
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
}

async function openHealth(page: Page) {
  await page.getByTestId('app-nav').locator('label', { hasText: 'Health' }).click();
  await expect(page.getByTestId('health-panel')).toBeVisible({ timeout: 15_000 });
}

async function openSettings(page: Page) {
  await expect(page.getByTestId('user-menu-btn')).toBeVisible({ timeout: 15_000 });
  if (!(await page.getByTestId('settings-panel').isVisible().catch(() => false))) {
    await page.getByTestId('user-menu-btn').click();
    await page.getByTestId('user-menu-settings').click();
  }
  await expect(page.getByTestId('settings-panel')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('health-device-panel')).toBeVisible({ timeout: 15_000 });
}

type MetricRow = {
  kind: string; presenceStatus: string; value: string | null; unit: string | null;
  calculationLocation: string; calculatorId: string; decoderId: string;
};

function metricRows(weight: string, bodyFat: string | null): MetricRow[] {
  const direct = { calculationLocation: 'none', calculatorId: 'none', decoderId: 'okok_parser_ios' };
  const comp = { calculationLocation: 'native_client', calculatorId: 'okok_v2lib_ios_port', decoderId: 'okok_parser_ios' };
  const row = (kind: string, presence: string, value: string | null, unit: string | null, stamps: object): MetricRow =>
    ({ kind, presenceStatus: presence, value, unit, ...stamps });
  const reported = (kind: string, value: string, unit: string | null) => row(kind, 'reported', value, unit, comp);
  const missing = (kind: string) => row(kind, 'missing', null, null, direct);
  return [
    row('weight', 'reported', weight, 'kg', direct),
    bodyFat
      ? row('impedance', 'reported', '512.5', 'Ohm', direct)
      : row('impedance', 'sentinel_missing', null, null, direct),
    bodyFat ? reported('body_fat_percent', bodyFat, '%') : missing('body_fat_percent'),
    bodyFat ? reported('water_percent', '48.0000', '%') : missing('water_percent'),
    bodyFat ? reported('muscle_percent', '33.0000', '%') : missing('muscle_percent'),
    bodyFat ? reported('protein_percent', '18.0000', '%') : missing('protein_percent'),
    bodyFat ? reported('bone_mass', '2.8000', 'kg') : missing('bone_mass'),
    bodyFat ? reported('lean_body_mass', '64.0000', 'kg') : missing('lean_body_mass'),
    bodyFat ? reported('basal_metabolic_rate', '1700.000', 'kcal') : missing('basal_metabolic_rate'),
    bodyFat ? reported('visceral_fat_index', '7.0000', null) : missing('visceral_fat_index'),
    bodyFat ? reported('metabolic_age', '31', null) : missing('metabolic_age'),
  ];
}

function syntheticEvent(
  i: number,
  instant: string,
  weight: string,
  bodyFat: string | null,
  withMadridLocal = false,
): Record<string, unknown> {
  return {
    contractVersion: '1.0',
    eventId: `00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`,
    measuredInstant: instant,
    measuredLocal: withMadridLocal ? instant.slice(0, 11) + '08:30:00' : null,
    measuredTimezone: withMadridLocal ? 'Europe/Madrid' : null,
    measuredOffsetSeconds: withMadridLocal ? 3600 : null,
    clientCreatedAt: null,
    deviceSlot: DEVICE_SLOT,
    deviceClassReported: 'OKOK C0',
    profileSnapshot: {
      ageYears: 41, sexCategory: 'female', sexEncoding: 'bool_isMale_v1',
      heightValue: '167', heightUnit: 'cm', profileConfigStatus: 'user_configured',
      unitPreferencesReported: null, activityLevelReported: null, athleteModeReported: null,
    },
    values: metricRows(weight, bodyFat),
    extensions: {},
  };
}

/** 23 weigh-ins every 3 days from 2026-01-01 (last: 2026-03-08), +1 same-day extra. */
function syntheticSeries(): Record<string, unknown>[] {
  const events: Record<string, unknown>[] = [];
  const base = Date.UTC(2026, 0, 1, 7, 30, 0);
  for (let i = 0; i < 23; i++) {
    const instant = new Date(base + i * 3 * 24 * 60 * 60 * 1000).toISOString().replace('.000Z', 'Z');
    let weight = (82 - i * 0.1).toFixed(3);
    if (i === 21) weight = '80.300';
    if (i === 22) weight = '80.000';
    const bodyFat = i < 2 ? null : (22 - (i - 2) * 0.05).toFixed(4);
    events.push(syntheticEvent(i + 1, instant, weight, bodyFat, i === 22));
  }
  // Second weigh-in on the first day (multiple measurements same day).
  events.push(syntheticEvent(255, '2026-01-01T18:00:00Z', '82.200', null));
  return events;
}

test('health dashboard: empty → paired → weight-only → composition → merged trend → detail', async ({ page }) => {
  test.setTimeout(240_000);

  await test.step('login lands on Finance; Health shows the no-device empty state', async () => {
    await loginUI(page);
    await openHealth(page);
    await expect(page.getByTestId('health-empty')).toContainText('No device paired yet');
    // Device arrival summary + pairing live in Settings now.
    await openSettings(page);
    await expect(page.getByTestId('health-device-summary-badge')).toContainText('No scale paired');
  });

  let credential = '';
  let pairingToken = '';
  let ownerScope = '';

  await test.step('pair via the existing device settings panel (authoritative flow)', async () => {
    await page.getByTestId('health-pairing-generate-btn').click();
    await expect(page.getByTestId('health-pairing-token-output')).toBeVisible();
    const tokenText = (await page.getByTestId('health-pairing-token-output').innerText()) ?? '';
    const match = tokenText.match(/hpair_[A-Za-z0-9_-]+/);
    expect(match, `pairing token not found in: ${tokenText}`).toBeTruthy();
    pairingToken = match![0];
    const exchanged = await page.evaluate(
      async ({ token, slot }) => {
        const res = await fetch('/api/v1/health/pairing-tokens/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pairingToken: token, deviceSlot: slot }),
        });
        return { status: res.status, body: (await res.json()) as { credential?: string; ownerScope?: string } };
      },
      { token: pairingToken, slot: DEVICE_SLOT },
    );
    expect(exchanged.status).toBe(201);
    credential = exchanged.body.credential ?? '';
    ownerScope = exchanged.body.ownerScope ?? '';
    expect(credential).toBeTruthy();
    expect(ownerScope).toBeTruthy();
  });

  await test.step('device panel refetches on visibility/focus after out-of-band pairing (no reload)', async () => {
    // The pairing above completed outside the panel; without a
    // refetch trigger it still shows the pre-pairing text.
    await expect(page.getByTestId('health-device-status')).toContainText(
      'No Health device is paired with your account yet.',
    );
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect(page.getByTestId('health-device-status')).toContainText(
      'A Health device is paired with your account.',
    );
  });

  await test.step('paired but no measurements: honest waiting state', async () => {
    await openHealth(page);
    await page.getByTestId('health-refresh-btn').click();
    await expect(page.getByTestId('health-empty')).toContainText('no weigh-ins yet');
    await openSettings(page);
    await expect(page.getByTestId('health-device-summary-badge')).toContainText('waiting for measurements');
  });

  const ingest = async (events: Record<string, unknown>[]) => {
    const results = await page.evaluate(
      async ({ cred, evs }) => {
        const out: number[] = [];
        for (const ev of evs) {
          const res = await fetch('/api/v1/health/measurement-events', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cred}` },
            body: JSON.stringify(ev),
          });
          out.push(res.status);
        }
        return out;
      },
      { cred: credential, evs: events },
    );
    expect(results.every((s) => s === 201 || s === 200)).toBeTruthy();
  };

  await test.step('weight-only history: latest + diff + composition-absent note', async () => {
    const [first, second] = syntheticSeries().slice(0, 2);
    await ingest([first, second]);
    await openHealth(page);
    await page.getByTestId('health-refresh-btn').click();
    await expect(page.getByTestId('health-latest-weight')).toContainText('81.9 kg');
    await expect(page.getByTestId('health-weight-diff')).toContainText('-0.1 kg');
    await expect(page.getByTestId('health-composition-empty')).toContainText('weight only');
    await expect(page.getByTestId('health-summary-weight-trend-point')).toHaveCount(2);
  });

  await test.step('full series: composition cards, merged trend, ranges, metric select', async () => {
    const rest = syntheticSeries().slice(2);
    await ingest(rest);
    // Second comparability bucket: an OKOK V11 weight-only weigh-in
    // (composition unsupported on that variant). It must be charted as
    // its own group, never merged into the main bucket's line.
    const v11Rows = metricRows('85.000', null).map((r) =>
      r.kind === 'weight' ? r : { ...r, presenceStatus: 'unsupported' },
    );
    await ingest([
      {
        ...syntheticEvent(254, '2026-01-03T07:30:00Z', '85.000', null),
        deviceClassReported: 'OKOK V11',
        values: v11Rows,
      },
    ]);
    await page.getByTestId('health-refresh-btn').click();

    await expect(page.getByTestId('health-latest-weight')).toContainText('80 kg');
    await expect(page.getByTestId('health-weight-diff')).toContainText('-0.3 kg');
    await expect(page.getByTestId('health-composition-card-body_fat_percent')).toContainText('21 %');

    // Trends live on their own page (task 16); the summary's compact
    // chart links there (legacy panel interim still renders the card).
    await page.getByTestId('health-summary-chart').getByRole('link', { name: 'Open Trends' }).click();
    await expect(page.getByTestId('health-trend-card')).toBeVisible();

    // 90-day default window anchored at the latest weigh-in covers all
    // 25 points (24 in the main bucket + the V11 bucket's single point).
    await expect(page.getByTestId('trend-point')).toHaveCount(25);
    await expect(page.getByTestId('trend-buckets')).toContainText('OKOK V11');
    await expect(page.getByTestId('trend-buckets')).toContainText('never combined');
    await page.getByTestId('health-trend-range').locator('label', { hasText: '30 days' }).click();
    await expect(page.getByTestId('trend-point')).toHaveCount(11);
    await page.getByTestId('health-trend-range').locator('label', { hasText: 'All' }).click();
    await expect(page.getByTestId('trend-point')).toHaveCount(25);

    // Merged trend: selecting a composition metric chip re-charts that series.
    await page.getByTestId('health-trend-chip-body_fat_percent').click();
    await expect(page.getByTestId('trend-point')).toHaveCount(21);
    const firstPointLabel = await page.getByTestId('trend-point').first().getAttribute('aria-label');
    expect(firstPointLabel).toContain('Body fat');
    // Back to weight for the detail step.
    await page.getByTestId('health-trend-chip-weight').click();
    await expect(page.getByTestId('trend-point')).toHaveCount(25);

    // Measurement lists are gone (graphs + latest card carry the data).
    await expect(page.getByTestId('health-recent')).toHaveCount(0);
    await expect(page.getByTestId('health-history')).toHaveCount(0);
  });

  await test.step('detail: values, human provenance, recorded local time — no secrets', async () => {
    await page.getByTestId('domain-nav-health-summary').click();
    await page.getByTestId('health-latest-view-btn').click();
    const detail = page.getByTestId('health-detail');
    await expect(detail).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('health-detail-weight')).toContainText('80 kg');
    await expect(detail).toContainText('Measured by the scale');
    await expect(detail).toContainText('Calculated by the scale app');
    await expect(detail).toContainText('Recorded 8 Mar 2026, 08:30 (Europe/Madrid)');
    await expect(detail).toContainText('Body fat');
    await expect(detail.getByText('Not in this measurement')).toHaveCount(0);

    // Hide the transient pairing-token output first (it is meant to be
    // shown once by the device panel), then assert no secret or raw
    // identifier appears anywhere in the panel's HTML — text or attrs.
    const tokenOutput = page.getByTestId('health-pairing-token-output');
    if (await tokenOutput.count()) {
      await page.getByTestId('health-pairing-hide-btn').click();
      await expect(tokenOutput).toHaveCount(0);
    }
    const panelHtml = (await page.locator('body').innerHTML()) ?? '';
    for (const secret of [
      credential, pairingToken, ownerScope, 'ownerScope', DEVICE_SLOT,
      'okok_parser_ios', 'okok_v2lib_ios_port',
      '00000000-0000-4000-8000-000000000017',
    ]) {
      expect(panelHtml).not.toContain(secret);
    }
    // Detail now opens in a sheet (task 17): close it so later steps
    // interact with the page again.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Measurement' })).toBeHidden();
  });

  await test.step('mobile viewport: dashboard usable without horizontal overflow', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('health-latest-weight')).toContainText('80 kg');
    await expect(page.getByTestId('app-nav')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  await test.step('Finance is unaffected and Health survives the round trip', async () => {
    await page.getByTestId('app-nav').locator('label', { hasText: 'Finance' }).click();
    await expect(page.getByTestId('finance-panel')).toBeVisible();
    await openHealth(page);
    await expect(page.getByTestId('health-latest-weight')).toContainText('80 kg');
  });
});
