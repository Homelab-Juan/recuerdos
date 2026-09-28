/**
 * End-to-end coverage for the assistant (`/ai`) and its entry points.
 *
 * DETERMINISM CONTRACT — read before changing an assertion here.
 *
 * These specs assert **structure, roles, presence and shape**, never values. The
 * account the suite signs into is seeded from a generator and is re-seeded
 * freely, so a spec that hard-codes "73,59 €" or "14 days" is a spec that will
 * fail the next time somebody regenerates the data. Concretely:
 *
 *  - no currency amounts, row counts or dates are asserted as literals;
 *  - a figure is checked as a *shape* (`/\d/`), never as a value;
 *  - where the product legitimately has two honest answers depending on what is
 *    in the database — a reply that cites a figure, or the honest "nothing is
 *    recorded yet" reply — both branches are asserted rather than one being
 *    picked, so the suite passes with a full dataset *and* an empty one.
 *
 * Everything is addressed by the `data-testid`s the surfaces publish
 * (`ai-input`, `ai-answer-<turnId>`, `ai-view-<turnId>`, …) or by ARIA roles, so
 * a copy or layout change cannot break them and a real regression cannot hide
 * behind a refactor.
 *
 * No serial mode: every test signs in for itself and owns its browser context
 * and its conversation, so there is no shared state to order. Forcing serial
 * would only make the suite slower.
 */
import { expect, test, type Page } from '@playwright/test';

import {
  askQuestion,
  assertNoUnexpectedConsoleErrors,
  chartKinds,
  fillAndSend,
  openRoute,
  recordConsoleErrors,
  revealSql,
  sessionFor,
  settledText,
  signInWithDevAccount,
  turnIds,
} from './helpers/ai';

/** The assistant's own example questions, so no spec hard-codes copy. */
const COACHING_QUESTION = 'I want to work out today';
const SPEND_TOTAL_QUESTION = 'How much did I spend this week?';
const BY_CATEGORY_QUESTION = 'Show my spending by category this month';
const BY_CATEGORY_CHIP = 'ai-suggestion-spendByCategory';

/**
 * A question the deterministic planner does not recognise, that the coaching
 * layer does not claim either, and that the rules-only engine cannot answer —
 * so it must land on the honest "I didn't understand that" path. Nonsense
 * tokens rather than a real subject, because a real subject is exactly what the
 * planner *would* recognise.
 */
const UNANSWERABLE_QUESTION = 'xyzzy plugh frobnicate the walrus';

/**
 * A reply either cites a figure read from the user's own profile, or — when
 * there is nothing recorded — says so and cites none. Both are honest; the
 * third option, a figure that is not in the data, is the bug the no-invention
 * rule exists to prevent. Matched on both shipped locales' wording so the check
 * does not depend on the device language.
 */
const HONEST_NO_DATA_REPLY = /nada registrado|nothing (is )?(logged|recorded)/i;

/** Any digit, with or without a thousands separator or a decimal comma. */
const FIGURE = /\d/;

test.beforeEach(async ({ page }) => {
  // A single test here does a real dev sign-in, mounts a route from cold, and
  // then runs several guarded local SQLite queries behind a render. Playwright's
  // 30 s default is below what that legitimately costs, and a timeout would read
  // as a product failure. It is a ceiling, not a wait: every step inside waits
  // on a real signal and returns as soon as it is met.
  test.setTimeout(180_000);
  recordConsoleErrors(page);
  await signInWithDevAccount(page);
});

test.afterEach(({ page }) => {
  // Runs for every test above, so a new unhandled error anywhere in the
  // assistant's surfaces fails the suite rather than going unnoticed.
  assertNoUnexpectedConsoleErrors(page);
});

/**
 * Wait until the local database can answer a question, before a test whose
 * assertions differ between "the local database has this account's data" and
 * "it does not".
 *
 * Without it those tests would pass vacuously against an empty — or an
 * unmigrated — database, the one outcome that cannot catch a regression. See
 * `AiSession.waitForLocalData` for what the gate actually checks.
 */
async function waitForData(page: Page): Promise<void> {
  const cycleClosed = await sessionFor(page).waitForLocalData();
  if (!cycleClosed) {
    test.info().annotations.push({
      type: 'ai-restore',
      description: 'the restore sync cycle never closed; only the queryable-database gate ran',
    });
  }
}

// ── 1 · Reachability ──────────────────────────────────────────────────────────

test('the assistant is reachable from the header control', async ({ page }) => {
  await openRoute(page, '/', 'home-ask');
  await page.getByTestId('header-ask-button').click();

  await page.waitForURL('**/ai', { timeout: 30_000 });
  await expect(page.getByTestId('ai-screen')).toBeVisible();
  // The composer is the screen's only input; without it the route renders a
  // shell that looks fine and cannot be used.
  await expect(page.getByTestId('ai-input')).toBeVisible();
  await expect(page.getByTestId('ai-send')).toBeVisible();
  // The empty state must offer somewhere to start, otherwise the screen is a
  // dead end for anyone who does not know what to type.
  await expect(page.getByTestId('ai-suggestion-spendTotal')).toBeVisible();
});

test('the AI settings surface is reachable from Settings', async ({ page }) => {
  await openRoute(page, '/settings/user', 'settings-ai-link');
  await page.getByTestId('settings-ai-link').click();

  await page.waitForURL('**/settings/ai', { timeout: 30_000 });
  await expect(page.getByTestId('ai-settings-engines')).toBeVisible();
  await expect(page.getByTestId('ai-engine-group')).toBeVisible();
  // The engines the assistant can answer with are listed, each addressable, and
  // the privacy summary is on the same screen: a user must be able to see which
  // engine answers and what it means for their data before asking anything.
  await expect(page.getByTestId('ai-engine-option-auto')).toBeVisible();
  await expect(page.getByTestId('ai-settings-privacy')).toBeVisible();
});

// ── 2 · A data turn renders a view ────────────────────────────────────────────

test('asking a question renders an answer over a view, with provenance', async ({ page }) => {
  await waitForData(page);
  await openRoute(page, '/ai', 'ai-screen');
  const turnId = await askQuestion(page, SPEND_TOTAL_QUESTION);

  // One sentence of prose over the view it produced.
  const answer = (await page.getByTestId(`ai-answer-${turnId}`).innerText()).trim();
  expect(answer.length, 'the data answer sentence was empty').toBeGreaterThan(0);
  expect(answer, 'the data answer leaked a raw key').not.toMatch(/\bundefined\b|\bNaN\b/);

  await expect(page.getByTestId(`ai-view-${turnId}`)).toBeVisible();
  // A view is rendered from the ViewSpec registry, which always emits *some*
  // block — a KPI, a chart, a table, or an explicit "nothing to show" line when
  // the window is empty. An empty container would mean the spec never rendered.
  const renderedText = await page
    .getByTestId(`ai-view-${turnId}`)
    .evaluate((node) => node.textContent?.trim().length ?? 0);
  expect(renderedText, 'the rendered view was empty').toBeGreaterThan(0);

  // Provenance is a first-class affordance, not a hidden debug menu: the query
  // that produced the view is one tap away and is a real, guarded statement.
  const sql = await revealSql(page, turnId);
  expect(sql, 'the provenance disclosure was empty').toMatch(/^\s*(SELECT|WITH)\b/i);
  expect(sql, 'the disclosed query did not read the transaction ledger').toMatch(
    /finance_transactions/i,
  );
});

// ── 3 · A coaching turn ───────────────────────────────────────────────────────

test('a coaching turn answers in prose, citing a figure only if the data has one', async ({
  page,
}) => {
  await waitForData(page);
  await openRoute(page, '/ai', 'ai-screen');
  const turnId = await askQuestion(page, COACHING_QUESTION);

  const reply = await settledText(page.getByTestId(`ai-reply-text-${turnId}`));
  expect(reply.length, 'the coach reply was empty').toBeGreaterThan(0);

  // The no-invention rule: a figure is read from the profile, or its absence is
  // stated. Both branches are asserted, so the spec holds for a seeded account
  // and an empty one.
  if (FIGURE.test(reply)) {
    expect(reply, 'a cited figure was a placeholder, not a number').not.toMatch(
      /\bundefined\b|\bNaN\b|\{[a-zA-Z]+\}/,
    );
  } else {
    expect(
      reply,
      'a reply with no figure must be the honest "nothing recorded yet" one, not a vague non-answer',
    ).toMatch(HONEST_NO_DATA_REPLY);
  }

  // A coaching turn is prose. Rendering a chart for it would mean the data
  // planner claimed a turn the coaching layer already owned.
  await expect(page.getByTestId(`ai-view-${turnId}`)).toHaveCount(0);
  // ...and it must leave the user somewhere to go next.
  await expect(page.getByTestId(`ai-followups-${turnId}`)).toBeVisible();
});

// ── 4 · A follow-up reuses the subject ────────────────────────────────────────

test('a follow-up reuses the subject of the turn above it', async ({ page }) => {
  await waitForData(page);
  await openRoute(page, '/ai', 'ai-screen');
  const first = await askQuestion(page, SPEND_TOTAL_QUESTION);
  const firstSql = await revealSql(page, first);
  expect(firstSql, 'the opening question produced no query').toMatch(/finance_transactions/i);

  // Deliberately typed rather than clicked: "the chip works" is not the
  // behaviour under test, "a bare anaphoric question inherits a subject" is.
  const followUp = await askQuestion(page, 'And by category?');

  // A follow-up is a *mixed* turn: an acknowledgement, so the user can see what
  // was understood, and the data the inherited subject produced.
  const acknowledgement = await settledText(page.getByTestId(`ai-reply-text-${followUp}`));
  expect(acknowledgement.length, 'the follow-up did not acknowledge the subject it read').toBeGreaterThan(
    0,
  );
  await expect(page.getByTestId(`ai-view-${followUp}`)).toBeVisible();
  await expect(page.getByTestId(`ai-engine-${followUp}`)).toBeVisible();
  await expect(page.getByTestId(`ai-error-${followUp}`)).toHaveCount(0);

  // The proof that the subject was inherited rather than re-guessed: the
  // resolved question regrouped the *previous* query by category, so the second
  // statement joins the categories table and the first one does not. Both are
  // planned SQL, so this holds whether or not the window has rows.
  const followUpSql = await revealSql(page, followUp);
  expect(followUpSql, 'the follow-up produced no query').toMatch(/finance_transactions/i);
  expect(
    followUpSql,
    'the follow-up did not regroup by the inherited dimension',
  ).toMatch(/finance_categories/i);
  expect(
    firstSql,
    'the opening question already grouped by category, so this proves nothing',
  ).not.toMatch(/finance_categories/i);
  expect(followUpSql, 'the follow-up re-ran the first question verbatim').not.toBe(firstSql);
});

// ── 5 · Refinement ────────────────────────────────────────────────────────────

test('refinement rewrites the view in place and reports a note', async ({ page }) => {
  await waitForData(page);
  await openRoute(page, '/ai', 'ai-screen');
  // Deliberately a question whose spec contains a chart when the window has rows
  // — "make it a bar chart" against a total (a KPI and a line of text) has
  // nothing to retype, so the retype path would never actually run.
  const turnId = await askQuestion(page, BY_CATEGORY_QUESTION);
  const viewId = `ai-view-${turnId}`;
  const before = await chartKinds(page, viewId);
  const turnsBefore = (await turnIds(page)).length;

  // Refinement is an explicit mode: the composer says so and offers a way out,
  // so a bare instruction is never mistaken for a new question.
  await page.getByTestId(`ai-refine-${turnId}`).click();
  await expect(page.getByTestId('ai-refining-hint')).toBeVisible();
  await expect(page.getByTestId('ai-cancel-refine')).toBeVisible();

  await fillAndSend(page, { input: 'ai-input', send: 'ai-send', text: 'make it a bar chart' });

  // It is a rewrite of the turn above, not a new turn: a refinement that
  // appended a question would leave the transcript with two answers to one
  // question.
  await expect(page.getByTestId(`ai-refinements-${turnId}`)).toBeVisible({ timeout: 30_000 });
  expect(await turnIds(page), 'refinement appended a new turn').toHaveLength(turnsBefore);

  const note = (await page.getByTestId(`ai-refinements-${turnId}`).innerText()).trim();
  expect(note.length, 'the refinement reported no note').toBeGreaterThan(0);

  // The view survives the rewrite either way. When the window had rows there is
  // a chart to retype, and asking for bars must produce bars; when it had none
  // there is no chart, and the app must say it cannot rather than invent one.
  await expect(page.getByTestId(viewId)).toBeVisible();
  const after = await chartKinds(page, viewId);
  if (before.some((kind) => kind.endsWith('chart'))) {
    expect(after, 'the chart disappeared during refinement').not.toHaveLength(0);
    expect(after, 'the chart was not switched to bars').toContain('Bar chart');
  } else {
    expect(
      after,
      'a view with no chart gained one from a refinement that could not retype anything',
    ).toHaveLength(0);
  }
  // Either way the turn did not turn into an error.
  await expect(page.getByTestId(`ai-error-${turnId}`)).toHaveCount(0);
});

// ── 6 · The error path ────────────────────────────────────────────────────────

test('an unanswerable question renders an alert and leaves the composer usable', async ({
  page,
}) => {
  // The second half of this test asks a real question, so the database has to be
  // queryable first — otherwise the failure it is asserting on is the app's, not
  // the assistant's.
  await waitForData(page);
  await openRoute(page, '/ai', 'ai-screen');
  const failed = await askQuestion(page, UNANSWERABLE_QUESTION);

  const alert = page.getByTestId(`ai-error-${failed}`);
  await expect(alert).toBeVisible();
  // The role is the whole point: a failure that is not announced is invisible to
  // a screen reader, and an inline failure in a chat is exactly the case where
  // it matters.
  await expect(alert).toHaveAttribute('role', 'alert');
  const message = (await alert.innerText()).trim();
  expect(message.length, 'the alert was empty').toBeGreaterThan(0);
  expect(message, 'the alert leaked a raw error or key').not.toMatch(
    /\bundefined\b|\bNaN\b|Error:/,
  );
  // A refusal must not dress itself up as an answer: no chart, no prose reply.
  await expect(page.getByTestId(`ai-view-${failed}`)).toHaveCount(0);
  await expect(page.getByTestId(`ai-reply-text-${failed}`)).toHaveCount(0);
  // A failure offers no next step — offering one walks the user further into
  // whatever just broke.
  await expect(page.getByTestId(`ai-followups-${failed}`)).toHaveCount(0);

  // The composer must survive the failure. A turn that leaves the input
  // permanently disabled is indistinguishable from a crashed screen.
  const next = await askQuestion(page, 'How many workouts this month');
  expect(next, 'the follow-up question reused the failed turn').not.toBe(failed);
  await expect(page.getByTestId(`ai-view-${next}`)).toBeVisible();
  await expect(page.getByTestId(`ai-error-${next}`)).toHaveCount(0);
});

// ── 7 · The engine badge ──────────────────────────────────────────────────────

test('every resolved turn carries an engine badge', async ({ page }) => {
  await openRoute(page, '/ai', 'ai-screen');

  // One coaching turn and one data turn: the badge is the only thing telling a
  // user which of four engines spoke, so it must not depend on which kind of
  // turn it was.
  const coaching = await askQuestion(page, COACHING_QUESTION);
  const data = await askQuestion(page, SPEND_TOTAL_QUESTION);

  for (const turnId of [coaching, data]) {
    const badge = page.getByTestId(`ai-engine-${turnId}`);
    await expect(badge, `turn ${turnId} resolved with no engine badge`).toBeVisible();
    const label = (await badge.innerText()).trim();
    expect(label.length, `turn ${turnId} had an empty engine badge`).toBeGreaterThan(0);
    // And it is named for assistive tech, not colour alone.
    const accessible = await badge.getAttribute('aria-label');
    expect(accessible ?? '', `turn ${turnId} had no accessible engine name`).not.toBe('');
  }
});

// ── 8 · Clearing the conversation ─────────────────────────────────────────────

test('clearing the conversation empties the transcript and restores the starters', async ({
  page,
}) => {
  await openRoute(page, '/ai', 'ai-screen');
  const turnId = await askQuestion(page, SPEND_TOTAL_QUESTION);
  await expect(page.getByTestId(`ai-turn-${turnId}`)).toBeVisible();
  // The clear control only exists once there is something to clear, so its
  // absence on an empty transcript is the correct state too.
  await expect(page.getByTestId('ai-clear')).toBeVisible();

  await page.getByTestId('ai-clear').click();

  await expect(page.getByTestId(`ai-turn-${turnId}`)).toHaveCount(0);
  expect(await turnIds(page), 'the transcript kept turns after a clear').toEqual([]);
  await expect(page.getByTestId('ai-clear')).toHaveCount(0);
  // The screen is usable again, not blank.
  await expect(page.getByTestId('ai-suggestion-spendTotal')).toBeVisible();
  await expect(page.getByTestId(BY_CATEGORY_CHIP)).toBeVisible();
});

// ── 9 · The home surface ──────────────────────────────────────────────────────

test('the home screen asks inline and answers without leaving the page', async ({ page }) => {
  await openRoute(page, '/', 'home-ask');
  await fillAndSend(page, {
    input: 'home-ask-input',
    send: 'home-ask-send',
    text: SPEND_TOTAL_QUESTION,
  });

  const answer = page.getByTestId('home-ask-answer');
  await expect(answer).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId('home-ask-answer-text')).not.toBeEmpty();
  await expect(page.getByTestId('home-ask-view')).toBeVisible();
  // The question genuinely travels: the answer offers the way into the full
  // thread, and the home surface can be reset back to its resting state.
  await expect(page.getByTestId('home-ask-open-assistant')).toBeVisible();
  await expect(new URL(page.url()).pathname).toBe('/');

  await page.getByTestId('home-ask-reset').click();
  await expect(page.getByTestId('home-ask-answer')).toHaveCount(0);
});

test('the home domain tiles navigate to their section', async ({ page }) => {
  const destinations = [
    { tile: 'home-tile-finance', path: '/finance' },
    { tile: 'home-tile-workouts', path: '/workouts' },
    { tile: 'home-tile-health', path: '/health' },
  ];

  for (const { tile, path } of destinations) {
    await openRoute(page, '/', tile);
    await page.getByTestId(tile).click();

    await page.waitForURL(`**${path}`, { timeout: 30_000 });
    expect(new URL(page.url()).pathname, `${tile} did not navigate`).toBe(path);
    expect(new URL(page.url()).pathname).not.toContain('/auth');
    // The destination is a real screen, not a blank shell: the tab bar marks the
    // section as current, which only happens once the route has mounted.
    await expect(page.locator('[role="navigation"] [aria-current="page"]')).toHaveCount(1);
  }
});
