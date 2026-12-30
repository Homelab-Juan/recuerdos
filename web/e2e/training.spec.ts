import { expect, test, type Page } from '@playwright/test';
import { localISO } from '../src/training/doc';

/**
 * Emulated-walker evidence (slice A): the findings from the click-around
 * audit become the pins. Fresh database, fresh context per test.
 *
 * 1. A null training document tells the truth instead of crashing
 *    (the bare-{} family: queue.ts S.workouts.filter, day-pick S.week![d]).
 * 2. Workout history lists newest first (the engine's list_workouts
 *    contract) with the volume math intact.
 * 3. The log dialog validates in human words and names its close button.
 * 4. Login speaks human on wrong password and on half-filled forms.
 * 5. Keyboard-only login reaches the app.
 * 6. An unconfigured coach instance says so and disables the triggers.
 * 7. Mobile: the tab bar is there with aria-current.
 * 8. The add-transaction sheet explains the empty state inside itself.
 * 9. The session survives a reload.
 * 10. (slice B, S3f) The body map shades the logged week and a fresh
 *     document keeps the card's honest empty state. It runs FOURTH: with
 *     workers:1 and one shared database, position is load-bearing — test 1
 *     holds the fresh-DB pin. Insert before it only at your peril.
 */

const OWNER = 'owner1';
const OWNER_PW = 'owner-password-123';

async function loginUI(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await page.getByTestId('login-name').fill(OWNER);
  await page.getByTestId('login-password').fill(OWNER_PW);
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 20_000 });
}

/** Log one set through the dialog; returns after the dialog closes. */
async function logSet(page: Page, opts: { date: string; name: string }) {
  await page.getByTestId('training-log-open').click();
  const dialog = page.getByRole('dialog');
  const form = dialog.getByTestId('training-log-form');
  await form.getByLabel('Date').fill(opts.date);
  await form.getByLabel('Workout').fill(opts.name);
  await form.getByLabel('Exercise').fill('bench');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  // Textbox role: 'Reps' also matches the segmented control's radio.
  await form.getByRole('textbox', { name: 'Weight (kg)' }).fill('60');
  await form.getByRole('textbox', { name: 'Reps' }).fill('5');
  await form.getByRole('button', { name: 'Log it' }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

/** Today as the app writes it: the dashboard's week filter is the
 *  profile's week over local dates, so a pin that needs "this week" must
 *  log its set into the current week. (doc.ts's own helper, imported —
 *  not mirrored — so a change of date basis moves both at once.) */

test('training: a fresh document tells the truth instead of crashing', async ({ page }) => {
  test.setTimeout(180_000);
  await loginUI(page);

  await page.goto('/training/summary');
  await expect(page.getByTestId('training-summary')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Cannot read properties')).toHaveCount(0);
  // Fresh document: the dashboard grid stays asleep behind its honest
  // empty state (the walker's expectation — CTA, not a wall of JS).
  await expect(
    page.getByText('The document holds no workouts yet — the dashboard wakes up with the first logged set.'),
  ).toBeVisible({ timeout: 30_000 });
  // Fresh document: the muscles card keeps its honest empty state — the
  // body map (S3f) does not exist yet, because there is no week to shade.
  await expect(page.getByTestId('training-body-map')).toHaveCount(0);

  await page.goto('/training/plans');
  await expect(page.getByTestId('training-plans')).toBeVisible({ timeout: 30_000 });
  // The week grid moved out of Plans into the Workouts page's Current card.
  await expect(page.getByTestId('doc-week')).toHaveCount(0);
  // The catalogue moved behind the drawer: the browse control is its door.
  await expect(page.getByTestId('training-plans-browse')).toBeVisible();
  await expect(page.getByText('Cannot read properties')).toHaveCount(0);

  // The Current card sits atop Workouts. The e2e boot has no Speediance
  // connection, so its honest state is the connect CTA — the card says so.
  await page.goto('/training/workouts');
  await expect(page.getByTestId('training-current')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Connect your Speediance account to see current sessions.')).toBeVisible();
});

test('training: history lists newest first and the volume math holds', async ({ page }) => {
  test.setTimeout(180_000);
  await loginUI(page);
  await page.goto('/training/workouts');
  const history = page.getByTestId('training-workouts');
  await expect(history).toBeVisible({ timeout: 30_000 });

  // Oldest first on purpose: if the list ever regresses to insertion
  // order, the first row stops being 2026-12-30.
  await logSet(page, { date: '2026-12-01', name: 'Old session' });
  await expect(history.locator('tbody tr')).toHaveCount(1);
  await logSet(page, { date: '2026-12-30', name: 'New session' });

  const rows = history.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('2026-12-30');
  await expect(rows.first()).toContainText('New session');
  await expect(rows.first()).toContainText('300'); // 60 kg × 5 reps
  await expect(rows.nth(1)).toContainText('2026-12-01');
});

test('training: the log dialog validates in human words and names its close', async ({ page }) => {
  test.setTimeout(180_000);
  await loginUI(page);
  await page.goto('/training/workouts');
  await page.getByTestId('training-log-open').click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // Every dialog's close button carries an accessible name (walker #6).
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();

  await dialog.getByTestId('training-log-form').getByRole('button', { name: 'Log it' }).click();
  await expect(dialog.getByText('Date, workout name and an exercise are required.')).toBeVisible();
});

test('training: the body map shades the week and speaks in one sentence', async ({ page }) => {
  test.setTimeout(180_000);
  await loginUI(page);
  // The spec shares one database across its tests, so the fresh-DB half of
  // the pin lives in the first test (the card keeps its honest empty
  // state — no map, no week to shade). Here the document already holds
  // sets: log one more into this week and the map must wake up with them.
  await page.goto('/training/workouts');
  await logSet(page, { date: localISO(), name: 'Body map session' });

  await page.goto('/training/summary');
  const map = page.getByTestId('training-body-map');
  await expect(map).toBeVisible({ timeout: 30_000 });
  // At least one worked muscle at full accent: the ramp is relative to the
  // hardest-worked muscle, so bench press's chest is always l4. The geometry
  // chunk lands lazily — the placeholder holds the space until it does.
  await expect(map.locator('path[data-level="4"]').first()).toBeVisible({ timeout: 30_000 });
  // The read-only map is ONE sentence for a screen reader: the worked
  // muscles, most-worked first (the back view never re-announces them).
  await expect(map.getByRole('img')).toHaveAttribute('aria-label', /Chest/, { timeout: 30_000 });
  // The text summary stays beside it — the map is the picture, the text
  // the sentence.
  const card = page.getByTestId('dashboard-muscles');
  await expect(card).toContainText('below ·', { timeout: 30_000 });
  await expect(card).toContainText('in range ·');
});

test('auth: login speaks human on wrong password and half-filled forms', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();

  // Enter with only the identifier: human wording, not "loginName …".
  await page.getByTestId('login-name').fill(OWNER);
  await page.getByTestId('login-name').press('Enter');
  await expect(page.getByTestId('login-error')).toContainText('Enter your login identifier and password.');

  await page.getByTestId('login-password').fill('wrong-password');
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('login-error')).toContainText('Invalid login identifier or password.');
});

test('auth: keyboard-only login reaches the app', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await page.getByTestId('login-name').focus();
  await page.keyboard.type(OWNER);
  await page.keyboard.press('Tab');
  await page.keyboard.type(OWNER_PW);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('login-screen')).toHaveCount(0);
});

test('coach: an unconfigured instance says so and disables the triggers', async ({ page }) => {
  test.setTimeout(120_000);
  await loginUI(page);
  await page.goto('/training/coach');
  // The e2e boot has no AI_PROVIDER_BASE_URL: the routes answer honestly
  // and the panel says so instead of 404-ing (walker #3).
  await expect(page.getByTestId('coach-unconfigured')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('coach-review')).toBeDisabled();
  await expect(page.getByTestId('coach-plan')).toBeDisabled();
  await expect(page.getByTestId('coach-debrief')).toBeDisabled();
});

test('mobile: the tab bar is there with aria-current', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loginUI(page);
  await page.goto('/training/summary');
  await expect(page.getByTestId('mobile-tab-bar')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('mobile-tab-training-summary')).toHaveAttribute('aria-current', 'page');
  // The training domain's primary action on the phone (walker #12):
  // the FAB carries the log dialog, the same action as the header button.
  await page.goto('/training/workouts');
  const fab = page.getByTestId('primary-action-btn');
  await expect(fab).toBeVisible({ timeout: 30_000 });
  await expect(fab).toHaveAttribute('aria-label', 'Log a set');
  await fab.click();
  await expect(page.getByRole('dialog', { name: 'Log a set' })).toBeVisible();
});

test('finance: the add-transaction sheet explains the empty state inside itself', async ({ page }) => {
  test.setTimeout(120_000);
  await loginUI(page);
  // The desktop inline affordance (the FAB is the mobile-only twin).
  await page.getByTestId('summary-add-transaction-btn').click();
  // Mantine v9's Drawer root is a display:contents wrapper (empty box);
  // the dialog role is the visible, labelled door.
  const sheet = page.getByRole('dialog', { name: 'Add transaction' });
  await expect(sheet).toBeVisible();
  // Fresh database: no accounts. The guidance must render inside the
  // sheet, not behind its overlay (walker #9).
  await expect(sheet.getByTestId('txn-no-accounts')).toBeVisible();
});

test('reload: the session survives', async ({ page }) => {
  test.setTimeout(120_000);
  await loginUI(page);
  await page.reload();
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('login-screen')).toHaveCount(0);
});
