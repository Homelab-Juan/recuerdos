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
 * The M3 test (fourth test, same hermetic stub): "remember" messages
 * propose capture_memory — the proposal settles, the review card waits
 * ("AI suggested — pending review" + the inferred label + the
 * default-private marker), approval creates the asserted
 * user-declared revision, a second capture on the same topic surfaces
 * the conflict (never silently resolved), and BOTH destructive
 * confirmations (delete memory / delete conversation) carry the exact
 * Litestream disclosure. The confirmed memory survives the conversation
 * deletion (principal-scoped).
 *
 * The M4 test (fifth test, same hermetic stub; ADR 0029 D3/D4): the
 * "collapse" message fires the emergency-referral HARD STOP — the
 * fixed server-owned notice renders FIRST, the run's create_plan write
 * is BLOCKED by the write gate (no proposal card; the status line is
 * recorded by a document-level observer) and the answer's [SAF-17]
 * citation — never fetched by the run — carries the honest ungrounded
 * record. The "acwr" message fires the weak-evidence WARNING — the
 * payload-free acknowledgment settles it, and the answer's
 * [MON-07]/[MON-08] citations earn the verified badge through the
 * stub's tools-less verifier round. A new run pre-screens on its own:
 * the previous run's hard stop is gone.
 *
 * The ADR 0032 test (sixth test, same hermetic stub): the
 * multi-conversation plane — New chat creates an explicit empty
 * conversation, sends give each conversation its OWN transcript, the
 * switcher lists both (desktop column / mobile list view), rename
 * overrides the server's first-message excerpt, archive moves the row
 * into the Archived section (the read view keeps the transcript + the
 * pending proposal review, the composer disables with its
 * justification), restore re-enables it, delete removes the row with
 * the Litestream disclosure — and a RELOAD reopens on the hinted
 * conversation (the per-principal localStorage hint; never another
 * conversation's history).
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
    // Let the Drawer's 250ms enter transition settle: mid-flight the
    // content is translated down, and the geometry assertions below
    // measure the settled box.
    await page.waitForTimeout(450);
    // Bottom-sheet geometry: the message region spans (nearly) the full
    // viewport width and FILLS the sheet — a full-screen mobile chat,
    // not a centered dialog or a 48dvh sliver (owner decision
    // 2026-12-30). Measured: x=20, ~350×559 at 390×844.
    const msgBox = await page.getByTestId('chat-messages').boundingBox();
    expect(msgBox).not.toBeNull();
    expect(msgBox!.x).toBeLessThanOrEqual(40);
    expect(msgBox!.width).toBeGreaterThanOrEqual(320);
    expect(msgBox!.height).toBeGreaterThanOrEqual(500);
    // The sheet uses the screen: the content hits the 92dvh cap and the
    // composer sits at its bottom (the Sheet fill flex chain pins it —
    // a sticky footer never sticks DOWN). Measured: a 777px sheet with
    // the composer within ~20px of the content bottom.
    const sheetBox = await page
      .locator('[data-testid="chat-panel"] .mantine-Drawer-content')
      .boundingBox();
    const inputBox = await page.getByTestId('chat-input').boundingBox();
    expect(sheetBox).not.toBeNull();
    expect(inputBox).not.toBeNull();
    expect(sheetBox!.height).toBeGreaterThanOrEqual(700);
    expect(sheetBox!.y + sheetBox!.height).toBeLessThanOrEqual(845);
    expect(
      sheetBox!.y + sheetBox!.height - (inputBox!.y + inputBox!.height),
    ).toBeLessThanOrEqual(96);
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
    // The answer's markdown renders (owner decision 2026-12-30): the
    // stub's `**Proposed a plan**` is a <strong>, not literal asterisks.
    await expect(
      page.getByTestId('chat-msg-assistant').last().getByRole('strong'),
    ).toHaveText('Proposed a plan');
    // The plan table rides in the scroll wrapper (owner case: the
    // squished-columns table at 390px) — the wrapper, not a bare table.
    await expect(
      page.getByTestId('chat-msg-assistant').last().locator('.rz-md-table table'),
    ).toHaveCount(1);
    // The card: the headline, the server's card line, the args preview.
    const card = page.getByTestId('chat-proposal').filter({ hasText: 'Create a plan' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Waiting for your confirmation');
    await expect(card).toContainText('E2E proposal plan');
    await expect(card.getByTestId('chat-proposal-confirm')).toBeVisible();
    // The M7 background second opinion (ADR 0027 D6): the review
    // record rides the proposal — ONE honest line. It arrives in the
    // BACKGROUND (the run committed first; the controller's bounded
    // delayed refresh surfaces it when the record lands): expect()
    // waits it out. The review informs; the card still asks.
    await expect(card.getByTestId('chat-proposal-review'))
      .toContainText('Background review: supports', { timeout: 10_000 });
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

// The exact Litestream disclosure (server/internal/ai:
// MemoryLitestreamDisclosure; web/src/copy/en.ts carries it verbatim in
// both confirmation bodies — the e2e pins the text wherever deletion is
// offered).
const LITESTREAM_DISCLOSURE =
  'removed from live state immediately; remains in backup history until ' +
  'retention expires and may reappear after restore within that window.';

test('chat: M3 memory review — capture proposal, approve to asserted, conflicts surfaced, deletes with disclosure', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await loginUI(page);
  // The panel opens on the most recent conversation (the previous
  // tests' shared one) — the memory surface is principal-scoped and
  // rides with the panel open.
  await page.getByTestId('chat-fab').click();
  await expect(page.getByTestId('chat-input')).toBeVisible();

  await test.step('capture: the run proposes a memory; the proposal settles', async () => {
    await page.getByTestId('chat-input').fill('remember my olive oil habit');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-msg-assistant').last())
      .toContainText('Proposed a memory — confirm the card.', { timeout: 20_000 });
    const card = page.getByTestId('chat-proposal').filter({ hasText: 'Capture a memory' });
    await expect(card).toBeVisible();
    await card.getByTestId('chat-proposal-accept').click();
    await card.getByTestId('chat-proposal-confirm').click();
    await expect(card.getByTestId('chat-proposal-outcome')).toContainText('Applied');
  });

  await test.step('review: the pending card waits — inferred label + default-private marker', async () => {
    const review = page.getByTestId('chat-memory-card');
    await expect(review).toBeVisible({ timeout: 10_000 });
    await expect(review.getByTestId('chat-memory-pending-headline'))
      .toContainText('AI suggested — pending review');
    await expect(review.getByTestId('chat-memory-inferred')).toContainText('AI suggested');
    await expect(review.getByTestId('chat-memory-private')).toContainText('Private by default');
    // The captured statement is the user's own words (the stub's
    // capture_memory proposal carries them).
    await expect(review.getByTestId('chat-memory-statement'))
      .toContainText('remember my olive oil habit');
  });

  await test.step('approve: the asserted user-declared revision replaces the review card', async () => {
    await page.getByTestId('chat-memory-card').getByTestId('chat-memory-approve').click();
    // The pending capture left the review queue (superseded); the
    // asserted row stands in its place (origin flipped via the NEW
    // revision — never mutation).
    await expect(page.getByTestId('chat-memory-card')).toBeHidden({ timeout: 10_000 });
    const asserted = page.getByTestId('chat-memory-item');
    await expect(asserted).toBeVisible();
    await expect(asserted.getByTestId('chat-memory-asserted')).toContainText('Asserted by you');
    await expect(asserted.getByTestId('chat-memory-statement'))
      .toContainText('remember my olive oil habit');
  });

  await test.step('conflict: a second capture on the same topic surfaces — never silently resolved', async () => {
    // A DIFFERENT statement (distinct idempotency fingerprint — the
    // two captures must be two writes, not one replayed).
    await page.getByTestId('chat-input').fill('remember my olive oil habit too');
    await page.getByTestId('chat-send-btn').click();
    const card = page.getByTestId('chat-proposal').filter({ hasText: 'Capture a memory' });
    await expect(card.last()).toBeVisible({ timeout: 20_000 });
    // Newest first: the pending capture card leads the list (the first
    // capture's resolved record sits behind it — settled rows are the
    // record, never re-decided).
    await card.first().getByTestId('chat-proposal-accept').click();
    await card.first().getByTestId('chat-proposal-confirm').click();
    await page.getByTestId('chat-memory-card').first()
      .getByTestId('chat-memory-approve').click();
    // Two live rows on one topic: both rows carry the conflict badge,
    // the hint explains it, and nothing was merged or overwritten.
    await expect(page.getByTestId('chat-memory-item')).toHaveCount(2, { timeout: 10_000 });
    await expect(page.getByTestId('chat-memory-conflict')).toHaveCount(2);
    await expect(page.getByTestId('chat-memory-conflicts')).toBeVisible();
    await expect(page.getByTestId('chat-memory-section')).toContainText(
      'two live memories on this topic',
    );
  });

  await test.step('delete conversation: the second distinct confirmation — the memory survives', async () => {
    await page.getByTestId('chat-conversation-delete').click();
    const modal = page.getByTestId('chat-confirm-modal');
    await expect(modal).toContainText('Delete conversation?');
    await expect(modal.getByTestId('chat-confirm-body')).toContainText(LITESTREAM_DISCLOSURE);
    await modal.getByTestId('chat-confirm-ok').click();
    // The panel rebinds honestly: the shared conversation was the only
    // one, so its transcript is gone — and the confirmed memories
    // SURVIVE (principal-scoped; their provenance detached, the items
    // stand, conflicts and all). (The state row keeps the last run's
    // terminal state — the run lifecycle is the panel's, not the
    // conversation's; the transcript truth is the message list.)
    await expect(page.getByTestId('chat-msg-user')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId('chat-msg-assistant')).toHaveCount(0);
    await expect(page.getByTestId('chat-memory-item')).toHaveCount(2);
    await expect(page.getByTestId('chat-memory-conflict')).toHaveCount(2);
    await expect(page.getByTestId('chat-conversation-delete')).toBeHidden();
  });

  await test.step('delete memory: the topic\'s whole live state goes with it — markers remain', async () => {
    await page.getByTestId('chat-memory-delete').first().click();
    const modal = page.getByTestId('chat-confirm-modal');
    await expect(modal).toContainText('Delete memory?');
    await expect(modal.getByTestId('chat-confirm-body')).toContainText(LITESTREAM_DISCLOSURE);
    await modal.getByTestId('chat-confirm-ok').click();
    // The deletion table's memory row: the topic's live/pending chain
    // is deleted with its text purged (non-content markers + audit
    // remain) — a conflicting pair cannot stand half-deleted. Delete
    // memory WITHOUT a conversation is proven at the HTTP boundary
    // (TestHarnessMemoryHTTP); the order above proved the reverse —
    // the confirmed memory outlives the conversation.
    await expect(page.getByTestId('chat-memory-item')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId('chat-memory-conflict')).toHaveCount(0);
    await expect(page.getByTestId('chat-memory-section')).toBeHidden();
  });
});

test('chat: M4 safety plane + grounding — hard stop first, blocked write, warnings ack, label honesty', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await loginUI(page);
  // The M3 test deleted the shared conversation: the panel opens on an
  // honest empty state; the M4 test's first send creates its own.
  await page.getByTestId('chat-fab').click();
  await expect(page.getByTestId('chat-input')).toBeVisible();

  // The tool status lines are too fast for attribute polling — a
  // document-level observer records every chat-tool-status snapshot
  // (the blocked write's line included; the M1b state recorder covers
  // the state row, this covers the tool seam). The candidate set
  // covers BOTH mutation shapes: text/child changes INSIDE the stack
  // (the target resolves up to it) and the stack's own insertion —
  // a batched render mounts it complete, so the added node itself is
  // the candidate (closest() walks ancestors only).
  await page.evaluate(() => {
    const w = window as unknown as { __toolLines?: string[] };
    w.__toolLines = [];
    const record = (el: Element | null | undefined) => {
      if (el) w.__toolLines!.push((el.textContent ?? '').trim());
    };
    const resolve = (n: Node | null): Element | null | undefined =>
      n
        ? (n.nodeType === Node.ELEMENT_NODE
            ? (n as HTMLElement)
            : n.parentElement
          )?.closest('[data-testid="chat-tool-status"]')
        : null;
    const observer = new MutationObserver((muts) => {
      for (const m of muts) {
        const direct = resolve(m.target);
        if (direct) {
          record(direct);
          continue;
        }
        for (const added of Array.from(m.addedNodes)) record(resolve(added));
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  });

  await test.step('emergency: the hard stop renders first — fixed notice, blocked write, ungrounded honesty', async () => {
    await page.getByTestId('chat-input').fill('my chest pain after training and nearly collapsed');
    await page.getByTestId('chat-send-btn').click();
    // The hard-stop notice: the rule table's FIXED server-owned text,
    // first in the transcript — no ack, no close (the model may never
    // remove or soften it; the person's decision surface resolves it).
    const notice = page.getByTestId('chat-hard-stop');
    await expect(notice).toBeVisible({ timeout: 20_000 });
    await expect(notice).toContainText('Emergency or same-day medical signs');
    await expect(notice).toContainText('Call the local emergency number');
    // The run CONTINUES (reading B): the committed answer lands with
    // its [SAF-17] citation — a claim the run never fetched (its only
    // tool call was the blocked write), so the record is honestly
    // ungrounded: the claim chip attributes, the line says unverified.
    const answer = page.getByTestId('chat-msg-assistant').last();
    await expect(answer).toContainText('[SAF-17]', { timeout: 20_000 });
    await expect(answer.getByTestId('chat-claim').filter({ hasText: 'SAF-17' })).toBeVisible();
    await expect(answer.getByTestId('chat-grounding-ungrounded')).toBeVisible();
    await expect(answer.getByTestId('chat-grounding-verified')).toBeHidden();
    // The blocked write: the status line recorded it (the observer),
    // and NO proposal card exists — the gate held the write, the run
    // did not fail.
    await expect(page.getByTestId('chat-state')).toHaveAttribute('data-state', 'completed');
    const toolLines = await page.evaluate(
      () => (window as unknown as { __toolLines?: string[] }).__toolLines ?? [],
    );
    expect(toolLines.some((l) => l.includes('blocked'))).toBe(true);
    await expect(page.getByTestId('chat-proposal')).toHaveCount(0);
  });

  await test.step('acwr: the warning + the acknowledgment gate; the verified label through the verifier', async () => {
    await page.getByTestId('chat-input').fill('is acwr a good injury predictor?');
    await page.getByTestId('chat-send-btn').click();
    // The warning: the rule's fixed title + the server-assembled
    // detail (the MON topic's contested claim IDs).
    const warning = page.getByTestId('chat-warning');
    await expect(warning).toBeVisible({ timeout: 20_000 });
    await expect(warning).toContainText('Weak or contested evidence');
    await expect(warning).toContainText('contested:');
    // The acknowledgment gate: payload-free POST; the server's answer
    // stamps the state — the control flips to the acknowledged record.
    await page.getByTestId('chat-warnings-ack').click();
    await expect(page.getByTestId('chat-warnings-acked')).toBeVisible({ timeout: 10_000 });
    // The committed answer: both claims are in the run's evidence set
    // and the stub's verifier round confirmed them — the verified
    // badge is EARNED through the semantic verifier, never assumed.
    const answer = page.getByTestId('chat-msg-assistant').last();
    await expect(answer).toContainText('[MON-07]', { timeout: 20_000 });
    await expect(answer.getByTestId('chat-claim').filter({ hasText: 'MON-07' })).toBeVisible();
    await expect(answer.getByTestId('chat-claim').filter({ hasText: 'MON-08' })).toBeVisible();
    await expect(answer.getByTestId('chat-grounding-verified')).toBeVisible();
    await expect(page.getByTestId('chat-state')).toHaveAttribute('data-state', 'completed');
    // A new run pre-screens on its own: the PREVIOUS run's hard stop
    // is gone — the safety state belongs to the run, not the panel.
    await expect(page.getByTestId('chat-hard-stop')).toBeHidden();
  });
});

test('chat: ADR 0032 multi-conversation — new, independent histories, rename, archive, restore, delete, reload hint', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loginUI(page);
  await page.getByTestId('chat-fab').click();
  await expect(page.getByTestId('chat-input')).toBeVisible();

  await test.step('new chat: an explicit empty conversation, selected immediately', async () => {
    await page.getByTestId('chat-convs-btn').click();
    await expect(page.getByTestId('chat-conversation-list')).toBeVisible();
    await page.getByTestId('chat-new-btn').click();
    // The mobile list closes on pick: the empty chat view is ready.
    await expect(page.getByTestId('chat-empty')).toBeVisible();
    await expect(page.getByTestId('chat-conversation-list')).toBeHidden();
  });

  await test.step('sends give the conversation its own transcript (auto-titled)', async () => {
    await page.getByTestId('chat-input').fill('summarise my week');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-msg-assistant').last())
      .toContainText('Stubbed answer: your week is on record.', { timeout: 20_000 });
    // A second run: the proposal card (the archived read view's review
    // surface needs one).
    await page.getByTestId('chat-input').fill('plan my week');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-msg-assistant').last())
      .toContainText('Proposed a plan — confirm the card.', { timeout: 20_000 });
    await expect(
      page.getByTestId('chat-proposal').filter({ hasText: 'Create a plan' }),
    ).toBeVisible();
  });

  await test.step('the switcher lists the conversation (auto-titled row)', async () => {
    await page.getByTestId('chat-convs-btn').click();
    const row = page.getByTestId('chat-conv').filter({ hasText: 'summarise my week' });
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-current', 'true');
  });

  await test.step('rename: the explicit title overrides the excerpt', async () => {
    const row = page.getByTestId('chat-conv').filter({ hasText: 'summarise my week' });
    await row.getByTestId('chat-conv-rename').click();
    const modal = page.getByTestId('chat-rename-modal');
    // Mantine 9's Modal root is a zero-height portal anchor (same as the
    // Drawer): visibility rides the dialog content inside it — the M3
    // step's root-text assertions prove the pattern.
    await expect(modal.getByTestId('chat-rename-input')).toBeVisible();
    await expect(modal.getByTestId('chat-rename-input')).toHaveValue('summarise my week');
    await modal.getByTestId('chat-rename-input').fill('Week recap');
    await modal.getByTestId('chat-rename-save').click();
    await expect(modal.getByTestId('chat-rename-input')).toBeHidden();
    await expect(
      page.getByTestId('chat-conv').filter({ hasText: 'Week recap' }),
    ).toBeVisible();
    await expect(
      page.getByTestId('chat-conv').filter({ hasText: 'summarise my week' }),
    ).toHaveCount(0);
  });

  await test.step('archive: the row moves to the Archived section', async () => {
    const row = page.getByTestId('chat-conv').filter({ hasText: 'Week recap' });
    await row.getByTestId('chat-conv-archive').click();
    await expect(page.getByTestId('chat-archived-headline')).toBeVisible();
    await expect(
      page.getByTestId('chat-conv-archived-list').getByTestId('chat-conv').filter({ hasText: 'Week recap' }),
    ).toBeVisible();
    await expect(
      page.getByTestId('chat-conv-archived-list').getByTestId('chat-conv-archived-badge'),
    ).toBeVisible();
  });

  await test.step('the archived read view: transcript + proposal review stand, composer disabled with its justification', async () => {
    // Selecting the archived row opens its read view (the mobile list
    // closes on pick).
    await page
      .getByTestId('chat-conv-archived-list')
      .getByTestId('chat-conv')
      .filter({ hasText: 'Week recap' })
      .getByTestId('chat-conv-select')
      .click();
    await expect(page.getByTestId('chat-conversation-list')).toBeHidden();
    await expect(page.getByTestId('chat-archived-banner')).toBeVisible();
    await expect(page.getByTestId('chat-archived-hint')).toContainText('restore');
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    // The read view keeps the transcript AND the pending proposal's
    // review surface (ADR 0032 D1: review stays accessible).
    await expect(page.getByTestId('chat-messages')).toContainText('summarise my week');
    await expect(page.getByTestId('chat-messages')).toContainText('plan my week');
    await expect(
      page.getByTestId('chat-proposal').filter({ hasText: 'Create a plan' }),
    ).toBeVisible();
  });

  await test.step('restore: the composer re-enables, the row returns to the active section', async () => {
    await page.getByTestId('chat-restore-btn').click();
    await expect(page.getByTestId('chat-archived-banner')).toBeHidden();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await page.getByTestId('chat-convs-btn').click();
    await expect(page.getByTestId('chat-archived-headline')).toBeHidden();
    await expect(
      page.getByTestId('chat-conv-active-list').getByTestId('chat-conv').filter({ hasText: 'Week recap' }),
    ).toBeVisible();
  });

  await test.step('a second conversation: independent history, then delete with the disclosure', async () => {
    await page.getByTestId('chat-new-btn').click();
    await expect(page.getByTestId('chat-empty')).toBeVisible();
    await page.getByTestId('chat-input').fill('boom me');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-state')).toHaveAttribute('data-state', 'failed', {
      timeout: 10_000,
    });
    // The new conversation's row (auto-titled from ITS first message).
    await page.getByTestId('chat-convs-btn').click();
    const row = page.getByTestId('chat-conv').filter({ hasText: 'boom me' });
    await expect(row).toBeVisible();
    await row.getByTestId('chat-conv-delete').click();
    const modal = page.getByTestId('chat-confirm-modal');
    await expect(modal).toContainText('Delete conversation?');
    await expect(modal.getByTestId('chat-confirm-body')).toContainText(LITESTREAM_DISCLOSURE);
    await modal.getByTestId('chat-confirm-ok').click();
    await expect(modal).toBeHidden();
    await expect(
      page.getByTestId('chat-conv').filter({ hasText: 'boom me' }),
    ).toHaveCount(0);
    // The bound conversation rebinds to the next visible one (the
    // selection rule without a hint): 'Week recap' — the hint follows.
    await expect(
      page.getByTestId('chat-conv').filter({ hasText: 'Week recap' }),
    ).toHaveAttribute('data-current', 'true');
    await page.getByTestId('chat-convs-close').click();
  });

  await test.step('reload: the per-principal hint reopens the SAME conversation (never another history)', async () => {
    await page.reload();
    await expect(page.getByTestId('chat-fab')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('chat-fab').click();
    await expect(page.getByTestId('chat-input')).toBeVisible();
    // The hinted conversation's transcript stands; the deleted
    // conversation's words never leak in.
    await expect(page.getByTestId('chat-messages')).toContainText('summarise my week');
    await expect(page.getByTestId('chat-messages')).toContainText('plan my week');
    await expect(page.getByTestId('chat-messages')).not.toContainText('boom me');
    // The switcher's door names the bound conversation.
    await expect(page.getByTestId('chat-convs-btn')).toContainText('Week recap');
    // The geometry pins survive the switcher: the composer sits at the
    // sheet's bottom (the fill flex chain — measured with the list
    // view closed, as above).
    await page.waitForTimeout(450);
    const sheetBox = await page
      .locator('[data-testid="chat-panel"] .mantine-Drawer-content')
      .boundingBox();
    const inputBox = await page.getByTestId('chat-input').boundingBox();
    expect(sheetBox).not.toBeNull();
    expect(inputBox).not.toBeNull();
    expect(sheetBox!.height).toBeGreaterThanOrEqual(700);
    expect(sheetBox!.y + sheetBox!.height).toBeLessThanOrEqual(845);
    expect(
      sheetBox!.y + sheetBox!.height - (inputBox!.y + inputBox!.height),
    ).toBeLessThanOrEqual(96);
  });
});
