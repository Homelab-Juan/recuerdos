import { expect, test, type Page } from '@playwright/test';

/**
 * Chat e2e (M1b, ADR 0027 D6; TESTING_STRATEGY §2.1) against the
 * hermetic stub tool-loop provider (run-chat-e2e.sh — no Pyroclast):
 *
 * - 390×844: the chat FAB mirrors the primary FAB's geometry (same
 *   bottom offset, left vs right), visible above the tab bar;
 * - the panel opens as a bottom sheet: honest empty state, enabled
 *   composer, NO offline/queued durability badge anywhere;
 * - a send records the full state-machine transcript (pending →
 *   streaming → tool-running → completed) via a document-level
 *   MutationObserver — the tool round is too fast for attribute
 *   polling alone — and commits the answer with its citation chip;
 * - cancel mid-run settles truthfully as cancelled (partial output
 *   stays visible, composer re-enables);
 * - a provider failure is honest: failed state, no fabricated answer;
 * - keyboard: focus the FAB + Enter opens, ESC closes, focus enters;
 * - desktop (1280×800): the FAB stays visible (the right + FAB does
 *   not) and the panel opens as a ~440px right side panel.
 *
 * The M1c proposal test (second test, same hermetic stub): a "plan"
 * message proposes create_plan — the run completes, the proposal card
 * waits ("Waiting for your confirmation"), accept + confirm settles the
 * row as Applied; an "annotate" message proposes annotate_session —
 * reject + confirm settles it terminally as Rejected. Both cards stand
 * (newest first); the settled rows are the record.
 *
 * The M2 test (third test, same hermetic stub): a "similar" message
 * runs find_similar_exercises — the read EXECUTES in-run against the
 * embedded library (no remote write, ADR 0021); the tool line and the
 * citation chip name the tool.
 *
 * Geometry note: Mantine 9's Drawer root Box (data-testid="chat-panel")
 * is a zero-height portal anchor — its overlay and inner are
 * position:fixed — so open/close and geometry assertions target the
 * elements INSIDE the sheet (the composer is always rendered while
 * open; the message region carries the sheet's geometry).
 */

const OWNER = 'owner1';
const OWNER_PW = 'owner-password-123';

async function loginUI(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await page.getByTestId('login-name').fill(OWNER);
  await page.getByTestId('login-password').fill(OWNER_PW);
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
}

interface StateEntry {
  state: string;
  text: string;
}

/**
 * Record every chat-state transition. Document-level subtree observer:
 * the panel re-creates the state element on every open, and the
 * observer pushes one entry per mutation record (a batched render still
 * records each transition).
 */
async function installStateRecorder(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __chatStates?: StateEntry[] };
    w.__chatStates = [];
    const observer = new MutationObserver((muts) => {
      for (const m of muts) {
        const el = m.target as HTMLElement;
        if (el.getAttribute('data-testid') === 'chat-state') {
          w.__chatStates!.push({
            state: el.getAttribute('data-state') ?? '',
            text: (el.textContent ?? '').trim(),
          });
        }
      }
    });
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-state'],
    });
  });
}

async function recordedStates(page: Page): Promise<StateEntry[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __chatStates?: StateEntry[] }).__chatStates ?? [],
  );
}

/** True when `want` appears in `seq` as an order-preserving subsequence. */
function hasSubsequence(seq: string[], want: string[]): boolean {
  let i = 0;
  for (const s of seq) {
    if (s === want[i]) i += 1;
    if (i === want.length) return true;
  }
  return false;
}

test('chat: mobile-first FAB, truthful run states, cancel, honest failure, keyboard, desktop side panel', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loginUI(page);

  await test.step('geometry: the chat FAB mirrors the primary FAB, left vs right', async () => {
    // The primary (+) FAB is registered by the Finance summary and is
    // mobile-only; the chat FAB is visible at ALL viewports.
    await expect(page.getByTestId('chat-fab')).toBeVisible();
    await expect(page.getByTestId('primary-action-btn')).toBeVisible();
    const chatBox = await page.getByTestId('chat-fab').boundingBox();
    const primBox = await page.getByTestId('primary-action-btn').boundingBox();
    expect(chatBox).not.toBeNull();
    expect(primBox).not.toBeNull();
    // Mirrored geometry: same 56px size, same bottom offset.
    expect(Math.round(chatBox!.width)).toBe(56);
    expect(Math.round(chatBox!.height)).toBe(56);
    expect(Math.round(primBox!.width)).toBe(56);
    expect(Math.round(chatBox!.y + chatBox!.height)).toBe(
      Math.round(primBox!.y + primBox!.height),
    );
    // Left vs right: chat at left:16, primary at right:16.
    expect(chatBox!.x).toBeLessThanOrEqual(20);
    expect(chatBox!.x).toBeLessThan(primBox!.x);
    expect(primBox!.x + primBox!.width).toBeGreaterThanOrEqual(390 - 20);
  });

  await test.step('keyboard: focusing the FAB + Enter opens; ESC closes; focus enters the panel', async () => {
    await page.getByTestId('chat-fab').focus();
    await page.keyboard.press('Enter');
    // The composer is always rendered inside the open sheet: its
    // visibility IS the panel's visibility (the Drawer root is a
    // zero-height portal anchor).
    await expect(page.getByTestId('chat-input')).toBeVisible();
    // Focus moves into the panel (the Drawer's focus trap): the active
    // element is a descendant of the chat-panel root. The trap engages
    // as the entry transition settles, so poll rather than sample once.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const panel = document.querySelector('[data-testid="chat-panel"]');
            const active = document.activeElement;
            return !!panel && !!active && panel.contains(active);
          }),
        { timeout: 5_000 },
      )
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('chat-input')).toBeHidden();
  });

  await test.step('open: honest empty state, enabled composer, no offline/queued badge', async () => {
    await page.getByTestId('chat-fab').click();
    await expect(page.getByTestId('chat-input')).toBeVisible();
    // Bottom-sheet geometry: the message region spans (nearly) the full
    // viewport width and is tall — a mobile bottom sheet, not a
    // centered dialog. (Measured: x=20, 350×405 at 390×844.)
    const msgBox = await page.getByTestId('chat-messages').boundingBox();
    expect(msgBox).not.toBeNull();
    expect(msgBox!.x).toBeLessThanOrEqual(40);
    expect(msgBox!.width).toBeGreaterThanOrEqual(320);
    expect(msgBox!.height).toBeGreaterThanOrEqual(380);
    // A fresh bootstrap has no conversations: honest empty state + composer.
    await expect(page.getByTestId('chat-empty')).toBeVisible();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    // No offline chat durability claim anywhere in the panel: chat has no
    // outbox — "Pending…" is a run lifecycle state, not a storage badge.
    const panelText = (
      (await page.evaluate(
        () => document.querySelector('[data-testid="chat-panel"]')?.innerText ?? '',
      )) ?? ''
    ).toLowerCase();
    // Sanity: the panel text really captured the sheet's rendered text.
    expect(panelText).toContain('no messages yet');
    expect(panelText).not.toContain('queued');
    expect(panelText).not.toContain('saved on this device');
    expect(panelText).not.toContain('pending sync');
  });

  await test.step('send: pending → streaming → tool-running → committed answer + citation', async () => {
    await installStateRecorder(page);
    await page.getByTestId('chat-input').fill('summarise my week');
    await page.getByTestId('chat-send-btn').click();

    // The committed answer lands (run.finished reloads the transcript).
    const answer = page.getByTestId('chat-msg-assistant').last();
    await expect(answer).toBeVisible({ timeout: 20_000 });
    await expect(answer).toContainText('Stubbed answer: your week is on record.');
    // The user message is in the transcript (persisted by the run start).
    await expect(page.getByTestId('chat-msg-user').last()).toContainText('summarise my week');
    // Tool attribution: the citation chip names the tool (labels only).
    await expect(
      page.getByTestId('chat-citation').filter({ hasText: 'weekly_summary' }),
    ).toBeVisible();
    // The state machine recorded the full journey — the tool round is a
    // few ms wide, so the MutationObserver transcript is the evidence
    // (attribute polling alone would miss it).
    const states = await recordedStates(page);
    const seq = states.map((s) => s.state);
    expect(hasSubsequence(seq, ['pending', 'streaming', 'tool-running', 'completed'])).toBe(true);
    const toolEntry = states.find((s) => s.state === 'tool-running');
    expect(toolEntry).toBeTruthy();
    expect(toolEntry!.text).toContain('weekly_summary');
    // The terminal state is honest and the composer is free again.
    await expect(page.getByTestId('chat-state')).toHaveAttribute('data-state', 'completed');
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-cancel-btn')).toBeHidden();
    // The committed answer renders ONCE: the draft bubble yields to the
    // reloaded transcript — the streamed text is never duplicated.
    await expect(page.getByTestId('chat-msg-assistant-draft')).toBeHidden();
  });

  await test.step('cancel: a slow run cancels truthfully mid-stream (Enter sends)', async () => {
    await page.getByTestId('chat-input').fill('slow cancel me');
    // Enter sends (Shift+Enter would newline); the send button stays the
    // mobile affordance, Enter is the keyboard one.
    await page.getByTestId('chat-input').press('Enter');
    await expect(page.getByTestId('chat-state')).toHaveAttribute('data-state', 'streaming', {
      timeout: 10_000,
    });
    // The partial output is visible while streaming, cancel is offered.
    await expect(page.getByTestId('chat-msg-assistant-draft')).toBeVisible();
    await expect(page.getByTestId('chat-cancel-btn')).toBeVisible();
    await page.getByTestId('chat-cancel-btn').click();
    await expect(page.getByTestId('chat-state')).toHaveAttribute('data-state', 'cancelled', {
      timeout: 10_000,
    });
    await expect(page.getByTestId('chat-state')).toContainText('Cancelled');
    // Truthful aftermath: the partial output stays visible, the composer
    // re-enables, and no answer was claimed.
    await expect(page.getByTestId('chat-msg-assistant-draft')).toBeVisible();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-cancel-btn')).toBeHidden();
  });

  await test.step('boom: the provider fails honestly — no fabricated answer', async () => {
    await page.getByTestId('chat-input').fill('boom me');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-state')).toHaveAttribute('data-state', 'failed', {
      timeout: 10_000,
    });
    await expect(page.getByTestId('chat-state')).toContainText('The run failed');
    // The only assistant message is the earlier committed one: the failed
    // run fabricated nothing (it streamed no text either).
    await expect(page.getByTestId('chat-msg-assistant')).toHaveCount(1);
    await expect(page.getByTestId('chat-msg-assistant-draft')).toBeHidden();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
  });

  await test.step('desktop: the chat FAB stays and the panel opens as a right side panel', async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('chat-input')).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 800 });
    // The chat FAB is visible at ALL viewports; the right + FAB is not.
    await expect(page.getByTestId('chat-fab')).toBeVisible();
    await expect(page.getByTestId('primary-action-btn')).toBeHidden();
    await page.getByTestId('chat-fab').click();
    await expect(page.getByTestId('chat-input')).toBeVisible();
    // Side-panel affordance: the composer sits in a ~440px column on the
    // right, reaching the bottom of the viewport. (Measured: input at
    // x=860, 334×36, bottom=682 at 1280×800.)
    const inputBox = await page.getByTestId('chat-input').boundingBox();
    expect(inputBox).not.toBeNull();
    expect(inputBox!.x).toBeGreaterThanOrEqual(1280 - 460);
    expect(inputBox!.width).toBeLessThanOrEqual(440);
    expect(inputBox!.y + inputBox!.height).toBeGreaterThanOrEqual(800 - 160);
    // The message region is a tall column within the same ~440px width
    // (the full-height side panel; measured 400×470).
    const msgBox = await page.getByTestId('chat-messages').boundingBox();
    expect(msgBox).not.toBeNull();
    expect(msgBox!.width).toBeLessThanOrEqual(440);
    expect(msgBox!.height).toBeGreaterThanOrEqual(400);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('chat-input')).toBeHidden();
  });
});

test('chat: M1c write proposals — accept settles as applied, reject settles as rejected', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await loginUI(page);
  // The panel opens on the most recent conversation (the previous
  // test's) — the proposals ride with it (API_CONTRACT §3.7: loaded on
  // panel open, refreshed after each terminal run).
  await page.getByTestId('chat-fab').click();
  await expect(page.getByTestId('chat-input')).toBeVisible();

  await test.step('plan: the run completes and the proposal card waits for the decision', async () => {
    await page.getByTestId('chat-input').fill('plan my week');
    await page.getByTestId('chat-send-btn').click();
    // The committed answer names the waiting card (the model proposed;
    // nothing mutated in-run — the honest tool result rode the round).
    await expect(page.getByTestId('chat-msg-assistant').last())
      .toContainText('Proposed a plan — confirm the card.', { timeout: 20_000 });
    await expect(page.getByTestId('chat-state')).toHaveAttribute('data-state', 'completed');
    // The card: the headline, the server's card line, the args preview.
    const card = page.getByTestId('chat-proposal').filter({ hasText: 'Create a plan' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Waiting for your confirmation');
    await expect(card).toContainText('E2E proposal plan');
    await expect(card.getByTestId('chat-proposal-confirm')).toBeVisible();
  });

  await test.step('accept + confirm: the applied outcome settles the row', async () => {
    const card = page.getByTestId('chat-proposal').filter({ hasText: 'Create a plan' });
    // The row starts accepted (the proposal is the default yes); the
    // click makes the decision explicit.
    await card.getByTestId('chat-proposal-accept').click();
    await card.getByTestId('chat-proposal-confirm').click();
    // The server executed the write (the training registry created the
    // plan) and the row reports it honestly.
    await expect(card.getByTestId('chat-proposal-outcome')).toContainText('Applied');
    // The proposal resolved: no decision affordances remain.
    await expect(card.getByTestId('chat-proposal-confirm')).toBeHidden();
    await expect(card.getByTestId('chat-proposal-accept')).toBeHidden();
    await expect(card.getByTestId('chat-proposal-reject')).toBeHidden();
  });

  await test.step('annotate: a second proposal, rejected terminally', async () => {
    await page.getByTestId('chat-input').fill('annotate my session');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-msg-assistant').last())
      .toContainText('Proposed a note — confirm the card.', { timeout: 20_000 });
    const card = page.getByTestId('chat-proposal').filter({ hasText: 'Annotate a session' });
    await expect(card).toBeVisible();
    await card.getByTestId('chat-proposal-reject').click();
    await card.getByTestId('chat-proposal-confirm').click();
    // The terminal rejected row: the record stands, no buttons remain.
    await expect(card.getByTestId('chat-proposal-outcome')).toContainText('Rejected');
    await expect(card.getByTestId('chat-proposal-confirm')).toBeHidden();
    await expect(card.getByTestId('chat-proposal-accept')).toBeHidden();
    await expect(card.getByTestId('chat-proposal-reject')).toBeHidden();
    // Both cards stand — settled rows are the record (newest first: the
    // annotate card leads the list).
    await expect(page.getByTestId('chat-proposal')).toHaveCount(2);
  });
});

test('chat: M2 find_similar_exercises — the read-only tool line and citation name the tool', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await loginUI(page);
  // The panel opens on the most recent conversation (the previous
  // test's) — the read rides with it.
  await page.getByTestId('chat-fab').click();
  await expect(page.getByTestId('chat-input')).toBeVisible();

  await installStateRecorder(page);
  await page.getByTestId('chat-input').fill('find similar exercises');
  await page.getByTestId('chat-send-btn').click();

  // The read EXECUTED in-run (the embedded catalogue — no remote write):
  // the committed answer lands like any read run's.
  await expect(page.getByTestId('chat-msg-assistant').last())
    .toContainText('Ranked the library', { timeout: 20_000 });
  await expect(page.getByTestId('chat-state')).toHaveAttribute('data-state', 'completed');
  // Tool attribution: the citation chip names the M2 tool (labels only).
  await expect(
    page.getByTestId('chat-citation').filter({ hasText: 'find_similar_exercises' }),
  ).toBeVisible();
  // The state machine recorded the tool round naming the tool.
  const states = await recordedStates(page);
  const toolEntry = states.find((s) => s.state === 'tool-running');
  expect(toolEntry).toBeTruthy();
  expect(toolEntry!.text).toContain('find_similar_exercises');
});
