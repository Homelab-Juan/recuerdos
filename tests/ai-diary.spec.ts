/**
 * End-to-end coverage for the diary (`/diary`).
 *
 * DETERMINISM CONTRACT — read before changing an assertion here.
 *
 * The diary synthesises its days from whatever the account happens to contain,
 * and that account is re-seeded freely, so nothing here asserts a day count, a
 * currency amount, a date or a claim. What it asserts is structure, presence and
 * honesty:
 *
 *  - the plan panel and its evidence rows exist *whenever the plan makes a
 *    claim*; a plan that honestly declines to claim anything is asserted as that
 *    instead of being papered over;
 *  - a day with data renders the generated view, a day without renders the
 *    honest empty line — both branches are asserted, so the spec holds for a
 *    full window and a sparse one;
 *  - the backfill is bounded, so refresh is exercised until the window stops
 *    growing and only then is idempotency claimed.
 *
 * Regression guards worth naming, because both were real bugs here once:
 *
 *  - no raw i18n key path (`diary.*`, `ai.*`) may reach the rendered text. A
 *    missing key used to render as the literal key, so the screen read as
 *    machine output;
 *  - the pattern cards must not print the `figures` map, whose camelCase keys
 *    are a machine contract. `sharePct: 64` reached the UI once, and the claim
 *    already states every number it contains.
 *
 * No serial mode: each test signs in for itself and owns its browser context
 * and its diary store, so there is no shared state to order.
 */
import { expect, test, type Page } from '@playwright/test';

import {
  assertNoUnexpectedConsoleErrors,
  openRoute,
  recordConsoleErrors,
  resetPersistedDiary,
  sessionFor,
  settledDiaryDayKeys,
  signInWithDevAccount,
} from './helpers/ai';

/**
 * A key path reaching the screen verbatim: `diary.entry.nothing_recorded`,
 * `ai.no_match`. Matches in both shipped namespaces, in any locale, and only
 * when a dotted path with at least two segments follows — prose does not look
 * like that, a leaked key always does.
 */
const I18N_KEY_PATH = /\b(?:diary|ai)\.[a-z][A-Za-z0-9_]*(?:\.[a-z][A-Za-z0-9_]*)+\b/i;

/**
 * An internal figure key rendered as copy — the exact shape of the
 * `diary.plan.figure` template (`{name}: {value}`) that leaked once. Requires a
 * camelCase identifier immediately before the separator, which no sentence in
 * either locale produces: real copy writes the number before the colon
 * ("un 3 %: de 12 € a 15 €"), never a `wordCamelCase:` prefix.
 */
const INTERNAL_FIGURE_KEY = /\b[a-z][a-zA-Z0-9]*[A-Z][A-Za-z0-9]*\s*[:=]\s*-?[\d.,]+\s*%?/;

/** The honest "nothing was recorded on this day" line, in either locale. */
const NOTHING_RECORDED = /nada registrado|nothing recorded/i;

/** `YYYY-MM-DD`, the app's canonical day key. */
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Upper bound on refresh presses while the bounded backfill catches up
 * (`MAX_BACKFILL_DAYS` days per press, oldest first, capped at the store's
 * 30-day window). Reaching saturation from an empty store needs at most five
 * presses; ten leaves headroom without turning a real stall into a hang.
 */
const MAX_REFRESH_PRESSES = 10;

test.beforeEach(async ({ page }) => {
  // A diary refresh is three guarded queries per day and is bounded to a handful
  // of days per press, so the refresh test legitimately presses it several times
  // after a real dev sign-in. Playwright's 30 s default is below that; this is a
  // ceiling, not a wait — every step returns as soon as its signal is met.
  test.setTimeout(600_000);
  recordConsoleErrors(page);
  await signInWithDevAccount(page);
  // The diary synthesises its days from the *local* database, so until that
  // database can answer a question there is nothing to reason about: the plan
  // would honestly decline to claim anything and the evidence assertions would
  // never run. See `AiSession.waitForLocalData` for what the gate checks.
  const cycleClosed = await sessionFor(page).waitForLocalData();
  if (!cycleClosed) {
    test.info().annotations.push({
      type: 'diary-restore',
      description: 'the restore sync cycle never closed; only the queryable-database gate ran',
    });
  }
  // Start from a genuine first visit rather than inheriting a frozen store; see
  // `resetPersistedDiary` for why that matters.
  await resetPersistedDiary(page);
});

test.afterEach(({ page }) => {
  assertNoUnexpectedConsoleErrors(page);
});

/** Press refresh and return the day keys once the timeline has settled. */
async function pressRefresh(page: Page): Promise<string[]> {
  const refresh = page.getByTestId('diary-refresh');
  await expect(refresh).toBeEnabled({ timeout: 120_000 });
  await refresh.click();
  return settledDiaryDayKeys(page);
}

/** Assert a rendered region leaks neither a key path nor a figure key. */
async function expectNoLeaks(page: Page, testId: string, label: string): Promise<void> {
  const text = await page.getByTestId(testId).innerText();
  expect(text.match(I18N_KEY_PATH), `${label} rendered a raw i18n key path`).toBeNull();
  expect(text.match(INTERNAL_FIGURE_KEY), `${label} rendered an internal figure key`).toBeNull();
}

/**
 * Press refresh until the window stops growing, and return the day keys.
 *
 * The backfill is bounded (`MAX_BACKFILL_DAYS` days per press, oldest first), so
 * a first visit only reaches the recent slice and the older days of the window —
 * including the empty ones — are only visible after several presses. Returns
 * `saturated: false` if the window was still growing when the bound ran out, so
 * the caller can say so instead of claiming a property it did not observe.
 *
 * Invariant checked on every press: day keys stay well formed, unique, and
 * nothing already on screen disappears. A refresh may add days; it may never
 * drop or duplicate one.
 */
async function backfillDiaryWindow(
  page: Page,
): Promise<{ dayKeys: string[]; presses: number; saturated: boolean }> {
  let previous = await settledDiaryDayKeys(page);
  expect(previous.length, 'the first visit synthesised no days at all').toBeGreaterThan(0);

  let presses = 0;
  let unchangedPresses = 0;
  // Two consecutive no-change presses, not one: "idempotent" means repeating the
  // operation changes nothing, which one press cannot demonstrate — it could
  // equally mean the press did not run.
  while (presses < MAX_REFRESH_PRESSES && unchangedPresses < 2) {
    presses += 1;
    const current = await pressRefresh(page);

    expect(new Set(current).size, `day keys repeated after press ${presses}`).toBe(current.length);
    for (const key of current) expect(key, `malformed day key ${key}`).toMatch(DAY_KEY);
    for (const key of previous) {
      expect(current, `press ${presses} dropped the already-known day ${key}`).toContain(key);
    }

    unchangedPresses = current.join(',') === previous.join(',') ? unchangedPresses + 1 : 0;
    previous = current;
  }

  return { dayKeys: previous, presses, saturated: unchangedPresses >= 2 };
}

// ── 1 · The screen and the plan ───────────────────────────────────────────────

test('the diary renders, with a plan panel and its evidence rows', async ({ page }) => {
  await openRoute(page, '/diary', 'diary-screen');
  await expect(page.getByTestId('diary-timeline')).toBeVisible();
  await expect(page.getByTestId('diary-refresh')).toBeVisible();

  // The first visit synthesises the recent window, so the plan appears once the
  // backfill has produced days to reason about.
  await expect(page.getByTestId('diary-plan')).toBeVisible({ timeout: 180_000 });
  await settledDiaryDayKeys(page);

  const evidenceLists = page.locator('[data-testid^="diary-evidence-"]');
  const evidenceCount = await evidenceLists.count();
  if (evidenceCount === 0) {
    // Evidence is rendered inline, never behind a disclosure, so a plan that
    // makes no claim is the only acceptable reason for there being none.
    await expect(
      page.getByTestId('diary-plan-empty'),
      'the plan rendered no evidence and did not say it had no patterns',
    ).toBeVisible();
    return;
  }

  // Every evidence list is a real list of real rows, so a screen reader
  // announces a count instead of reading disconnected strings.
  for (let index = 0; index < evidenceCount; index += 1) {
    const list = evidenceLists.nth(index);
    const items = list.locator('[role="listitem"]');
    expect(await items.count(), 'an evidence list had no rows').toBeGreaterThan(0);
    await expect(list).toHaveAttribute('aria-label', /\d/);
  }
  await expectNoLeaks(page, 'diary-plan', 'the plan panel');
});

// ── 2 · Refresh ───────────────────────────────────────────────────────────────

test('refresh backfills without losing or duplicating a day, and is idempotent', async ({
  page,
}) => {
  await openRoute(page, '/diary', 'diary-screen');
  await expect(page.getByTestId('diary-plan')).toBeVisible({ timeout: 180_000 });

  const { dayKeys, presses, saturated } = await backfillDiaryWindow(page);
  expect(dayKeys.length, 'the diary had no days after backfilling').toBeGreaterThan(0);
  expect(presses, 'the backfill loop never pressed refresh').toBeGreaterThan(0);

  if (!saturated) {
    // Monotonic growth still held; claim nothing stronger, and say so rather
    // than asserting idempotency on a set that is still growing.
    test.info().annotations.push({
      type: 'diary-window',
      description: `refresh never saturated within ${MAX_REFRESH_PRESSES} presses; idempotency not asserted`,
    });
    return;
  }

  // Saturated: one more press must change nothing at all — same days, same
  // count, no duplicates. This is the property that makes refresh safe to leave
  // on screen as a habit rather than a one-off.
  const afterOneMore = await pressRefresh(page);
  expect(afterOneMore, 'a further refresh changed a saturated window').toEqual(dayKeys);
});

// ── 3 · Entry cards ───────────────────────────────────────────────────────────

test('days render a generated view, and an empty day renders an honest empty state', async ({
  page,
}) => {
  await openRoute(page, '/diary', 'diary-screen');
  await expect(page.getByTestId('diary-plan')).toBeVisible({ timeout: 180_000 });
  // A full window, not just the recent slice: the empty days live further back,
  // and the honest-empty branch is only observable once they are on screen.
  const { dayKeys } = await backfillDiaryWindow(page);
  expect(dayKeys.length, 'the diary had no days to render').toBeGreaterThan(0);

  for (const dayKey of dayKeys) {
    const card = page.getByTestId(`diary-entry-${dayKey}`);
    await expect(card, `no card for ${dayKey}`).toBeVisible();

    // A day is rendered either through the ViewSpec registry or, when the
    // builder declined, as the same facts in plain components. Exactly one of
    // the two, never neither.
    const generated = await page.getByTestId(`diary-entry-view-${dayKey}`).count();
    const fallback = await page.getByTestId(`diary-entry-fallback-${dayKey}`).count();
    expect(generated + fallback, `day ${dayKey} rendered neither a view nor a fallback`).toBe(1);
    await expectNoLeaks(page, `diary-entry-${dayKey}`, `the card for ${dayKey}`);

    // The day announces itself as a date plus a completeness word, so a
    // screen-reader user gets "2026-09-28. completo. …" instead of reading the
    // whole timeline, and the completeness is never carried by colour alone.
    const header = card.locator('[role="heading"]').first();
    const announced = (await header.getAttribute('aria-label')) ?? '';
    expect(announced, `the card for ${dayKey} announced no day`).toContain(dayKey);
    expect(
      announced.trim().length,
      `the card for ${dayKey} announced only the date, with no completeness word`,
    ).toBeGreaterThan(dayKey.length);
  }

  // A day with data must have gone through the registry: the generated view is
  // what gives a synthesised entry the shared accessibility floor, so a day
  // that fell back to plain components when it had something to show is the
  // regression this guards.
  const daysWithData: string[] = [];
  for (const dayKey of dayKeys) {
    if ((await page.getByTestId(`diary-entry-view-${dayKey}`).count()) === 1) daysWithData.push(dayKey);
  }
  if (daysWithData.length === 0) {
    test.info().annotations.push({
      type: 'diary-data-day',
      description: 'no day with data in the synthesised window; the generated-view branch was not exercised',
    });
  } else {
    const dayKey = daysWithData[0];
    const view = page.getByTestId(`diary-entry-view-${dayKey}`);
    const text = (await view.innerText()).trim();
    expect(text.length, `the generated view for ${dayKey} rendered nothing`).toBeGreaterThan(0);
    expect(text, `the generated view for ${dayKey} rendered an untranslated placeholder`).not.toMatch(
      /\{[a-zA-Z_]+\}|undefined|NaN/,
    );
  }

  // The honest-empty branch, asserted only when the window actually contains an
  // empty day. A day with nothing on it must say so in words; rendering a zero
  // instead would be a fabricated measurement.
  const emptyDays: string[] = [];
  for (const dayKey of dayKeys) {
    if ((await page.getByTestId(`diary-entry-fallback-${dayKey}`).count()) === 1) {
      emptyDays.push(dayKey);
    }
  }
  if (emptyDays.length === 0) {
    test.info().annotations.push({
      type: 'diary-empty-day',
      description: 'no empty day in the synthesised window; the honest empty state was not exercised',
    });
    return;
  }

  for (const dayKey of emptyDays) {
    const fallback = page.getByTestId(`diary-entry-fallback-${dayKey}`);
    const text = (await fallback.innerText()).trim();
    expect(text, `the empty day ${dayKey} rendered no message`).toMatch(NOTHING_RECORDED);
    // No figure at all, so no invented zero; and no generated chart, because a
    // one-block "nothing recorded" insight is a worse card than a plain line.
    expect(text, `the empty day ${dayKey} rendered a figure`).not.toMatch(/\d/);
    const charts = await fallback.locator('[role="img"]').count();
    expect(charts, `the empty day ${dayKey} rendered a chart`).toBe(0);
  }
});

// ── 4 & 5 · Nothing machine-shaped reaches the reader ──────────────────────────

test('no raw i18n key path reaches the rendered diary', async ({ page }) => {
  await openRoute(page, '/diary', 'diary-screen');
  await expect(page.getByTestId('diary-plan')).toBeVisible({ timeout: 180_000 });
  await settledDiaryDayKeys(page);

  // The whole screen, not just the parts with a testID: a key can leak from any
  // surface, and the failure mode is the user reading machine output.
  const body = await page.locator('body').innerText();
  const leaked = body.match(new RegExp(I18N_KEY_PATH, 'gi'));
  expect(leaked, `the diary rendered raw i18n keys: ${(leaked ?? []).join(', ')}`).toBeNull();
  expect(body, 'the diary rendered an untranslated placeholder').not.toMatch(
    /\{[a-zA-Z_]+\}|undefined|NaN/,
  );
});

test('the pattern cards do not render internal figure keys', async ({ page }) => {
  await openRoute(page, '/diary', 'diary-screen');
  await expect(page.getByTestId('diary-plan')).toBeVisible({ timeout: 180_000 });
  await settledDiaryDayKeys(page);

  const claims = page.locator('[data-testid^="diary-pattern-claim-"]');
  const claimCount = await claims.count();
  if (claimCount === 0) {
    await expect(
      page.getByTestId('diary-plan-empty'),
      'the plan rendered no pattern and did not say it had none',
    ).toBeVisible();
    return;
  }

  // The `figures` map on a pattern is the declared-figure contract the
  // no-invention check runs against — camelCase keys such as `sharePct`, machine
  // output by construction. It must not be printed.
  for (let index = 0; index < claimCount; index += 1) {
    const claim = claims.nth(index);
    const text = (await claim.innerText()).trim();
    expect(text.length, 'a pattern card rendered an empty claim').toBeGreaterThan(0);
    const leaked = text.match(new RegExp(INTERNAL_FIGURE_KEY, 'g'));
    expect(leaked, `a pattern claim printed internal figure keys: ${(leaked ?? []).join(', ')}`).toBeNull();
    expect(text, 'a pattern claim leaked a raw i18n key path').not.toMatch(
      new RegExp(I18N_KEY_PATH, 'i'),
    );
  }

  // And the whole plan region, which also carries the evidence labels.
  await expectNoLeaks(page, 'diary-plan', 'the plan panel');
});
