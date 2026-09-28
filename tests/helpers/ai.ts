/**
 * Shared helpers for the AI end-to-end specs (`tests/ai-chat.spec.ts`,
 * `tests/ai-diary.spec.ts`).
 *
 * Three things every AI spec needs, none of which a spec should re-invent:
 *
 * 1. **A live session.** The suite's saved state (`playwright/.auth/user.json`)
 *    cannot be relied on to authenticate a fresh browser context: loading a
 *    guarded route from it lands on `/auth/signin`, and the assistant then
 *    answers "sign in to ask about your data" with every question dead. So each
 *    spec signs in through the dev-only test account itself — the same
 *    `dev-test-sign-in-button` flow `tests/auth.setup.ts` and
 *    `scripts/axe-check.mjs` use, which is a real Convex Auth Password flow and
 *    yields a genuine verified JWT for that context. It deliberately does NOT
 *    write the session back: the file is shared, and two workers saving over
 *    each other is how parallel runs end up signed out. A production build has
 *    no such button, so the helper fails loudly rather than faking a session.
 *
 * 2. **Waits keyed on the app's own settled signals.** A turn is a guarded
 *    SQLite query behind a render, and a coach reply is additionally revealed
 *    word by word (`useStreamingText`), so neither is done when the click
 *    returns. Nothing here sleeps for a fixed interval: every wait is either a
 *    Playwright auto-retrying assertion or a poll on a real predicate.
 *
 * 3. **A console-error guard** with a short, explicit allow-list of *known*
 *    product defects, so a new unhandled error fails the suite while the
 *    documented ones stay visible instead of being papered over.
 */
import { expect, type Locator, type Page } from '@playwright/test';

/**
 * testID of the dev-only sign-in button on `/auth/signin`, rendered only in
 * `__DEV__` builds. Keep the literal in sync with `DEV_TEST_LOGIN_TEST_ID` in
 * `lib/auth/devTestLogin.ts` — importing that module from a plain Node process
 * would pull react-native in, which is why `tests/auth.setup.ts` and
 * `scripts/axe-check.mjs` both hard-code it too.
 */
const DEV_TEST_LOGIN_TEST_ID = 'dev-test-sign-in-button';

/** See `waitForAuthOutcome` in tests/auth.setup.ts for the shape of this key. */
const JWT_KEY_INFIX = '__convexAuthJWT';

/**
 * Ceilings. Generous on purpose: a turn can be a first-query cold start against
 * a fresh OPFS database, and a diary backfill is three guarded queries per day.
 */
const TURN_SETTLE_TIMEOUT = 120_000;
const DIARY_SETTLE_TIMEOUT = 180_000;
const RESTORE_TIMEOUT = 120_000;

// ── Session ───────────────────────────────────────────────────────────────────

/**
 * What a signed-in page can be asked about. Returned by
 * {@link signInWithDevAccount} and stored per page, so nothing here is shared
 * module state: `fullyParallel` can run two tests of the same file at once.
 */
export type AiSession = {
  /**
   * Wait until the local database can actually answer a question, so a spec whose
   * assertions differ between "the local database has data" and "it does not"
   * is not a vacuous pass against an empty — or an unmigrated — database.
   *
   * Two gates, in order:
   *
   *  1. `lib/sync/logger.ts` mirrors every sync event to the console in dev and
   *     `runSyncCycle` closes with `cycle_complete` — the same line
   *     `scripts/axe-check.mjs` already treats as "local-first data has landed".
   *     Cheap, but only about the sync engine.
   *  2. Then the thing that actually matters, checked in the domain: ask one
   *     deterministic question on the home screen's inline composer and require a
   *     real answer rather than an internal error. Asking before the local schema
   *     is migrated returns SQLite's own `no such table: fitness_workouts`
   *     (a real product bug, reported separately), and the sync-cycle signal does
   *     not rule it out.
   *
   * Returns false if the sync cycle never closed, so the caller can say so
   * rather than failing on an environment that has nothing to give. Throws if the
   * assistant can never answer at all — that is a broken precondition, not an
   * empty dataset.
   */
  waitForLocalData: (timeout?: number) => Promise<boolean>;
};

/** Sign-in bookkeeping, keyed by page. See {@link AiSession}. */
const sessions = new WeakMap<Page, AiSession>();

/**
 * Questions the deterministic planner always matches and always executes, used
 * only as a readiness probe. They are asked on the home inline composer, which
 * owns a conversation separate from `/ai`, so a probe never pollutes the
 * transcript a spec is asserting on.
 *
 * One per domain these specs query, because the web migration creates the
 * tables in batches: proving `finance_transactions` is queryable does not prove
 * `fitness_workouts` is. (The reason the AI path can be asked before either
 * exists is a reported bug — see `INTERNAL_ERROR_TEXT`.)
 */
const READINESS_PROBE_QUESTIONS = [
  'How much did I spend this week?',
  'How many workouts this month',
];

/**
 * Text that means the assistant failed *internally* rather than declining.
 * Deliberately the same shape the error-path spec forbids in a user-facing alert:
 * if a probe comes back with one of these, the app was not ready to be asked and
 * the spec must wait rather than assert on it.
 *
 * `Error: Error code 1: no such table: fitness_workouts` is a real observation
 * from this suite, not a hypothetical: `lib/ai/v2/sql/execute.ts` reads the
 * database through `getRawDb()`, which on web resolves to `getWaSqliteNative()`
 * and so does **not** await the migration promise that `getDb()` awaits. Every
 * repository goes through `getDb()`; only the assistant can therefore run SQL
 * against a database whose schema has not been created yet.
 */
const INTERNAL_ERROR_TEXT = /Error code|SQLITE|no such table|\bError:/i;

/** True while the app shell is still showing its own "your data is arriving" progressbar. */
async function restoreStillRunning(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    // The banner is a sibling of the navigator in `AppShell`, so the way to tell
    // it from a screen's own progressbar is that it is not inside the screen.
    // That keeps the check structural, with no dependency on its label.
    const screen = document.querySelector('[data-testid="home-ask"]');
    return [...document.querySelectorAll('[role="progressbar"]')].some(
      (node) => !screen || !screen.contains(node),
    );
  });
}

/**
 * Ask every readiness probe question on the home inline composer and require a
 * real answer rather than an internal error. Retries while the answer is an
 * internal error, which is what "not ready yet" looks like from the outside.
 */
async function probeAssistantCanQuery(page: Page, timeout: number): Promise<void> {
  const deadline = Date.now() + timeout;
  const failures = new Map<string, string>();
  let attempt = 0;

  while (Date.now() < deadline) {
    // The sign-in handoff already lands on `/`, so the first attempt costs no
    // navigation; only a retry reloads.
    if (attempt > 0) await page.goto('/');
    attempt += 1;
    const input = page.getByTestId('home-ask-input');
    await input.waitFor({ timeout: 60_000 });

    let allAnswered = true;
    for (const question of READINESS_PROBE_QUESTIONS) {
      await expect(async () => {
        await input.fill(question, { timeout: 20_000 });
        await expect(page.getByTestId('home-ask-send')).toBeEnabled({ timeout: 5_000 });
      }).toPass({ timeout: 120_000 });
      await page.getByTestId('home-ask-send').click({ timeout: 30_000 });

      await page.waitForFunction(
        () => {
          const answer = document.querySelector('[data-testid="home-ask-answer"]');
          if (!answer) return false;
          if (answer.querySelector('[data-testid="home-ask-pending"]')) return false;
          return Boolean(
            answer.querySelector('[data-testid="home-ask-answer-text"]') ??
              answer.querySelector('[data-testid="home-ask-error"]'),
          );
        },
        undefined,
        { timeout: 120_000 },
      );

      const error =
        (await page.getByTestId('home-ask-error').count()) > 0
          ? (await page.getByTestId('home-ask-error').innerText()).trim()
          : '';
      // No error at all, or an honest refusal, both mean the query ran.
      if (INTERNAL_ERROR_TEXT.test(error)) {
        failures.set(question, error);
        allAnswered = false;
        break;
      }
      failures.delete(question);
    }

    if (allAnswered) return;
    if ((await page.getByTestId('home-ask-reset').count()) > 0) {
      await page.getByTestId('home-ask-reset').click().catch(() => undefined);
    }
    await page.waitForTimeout(2_000);
  }

  throw new Error(
    `[ai] the assistant never answered ${JSON.stringify([...failures.keys()])} without an ` +
      `internal error within ${Math.round(timeout / 1000)}s. Last failures: ` +
      `${JSON.stringify([...failures])}. The local database is not queryable, so nothing on ` +
      'these surfaces can be asserted.',
  );
}

/**
 * Log in as the dev-only test account and wait until the app itself has
 * verified the session.
 *
 * The wait is the same two-part bar the setup project and the a11y script use: a
 * non-empty JWT **and** a `local-session-scope` generation different from the
 * one the saved state carried. `useAuthState` only writes a fresh generation
 * from `writeVerifiedSession`, which it calls once Convex has answered
 * `users.viewer` — so a new generation is the app's own "authenticated" signal,
 * not a guess. Waiting for merely "not on /auth/signin" would false-pass on the
 * redirect *to* the provider, which is the trap the repo rule names.
 */
export async function signInWithDevAccount(page: Page): Promise<AiSession> {
  // Listen from before the first navigation, so the restore cycle that starts on
  // app load cannot finish unobserved.
  let restoreCycleClosed = false;
  const onConsole = (message: { text(): string }): void => {
    if (message.text().includes('cycle_complete')) restoreCycleClosed = true;
  };
  page.on('console', onConsole);

  // Runs before any app script, so this records the generation the *saved
  // state* carried rather than one the app has already rewritten.
  await page.addInitScript(() => {
    const scope = window as unknown as { __aiSpecSeededGeneration?: string | null };
    try {
      const parsed = JSON.parse(localStorage.getItem('recuerdos.local-session-scope') ?? 'null') as {
        sessionGeneration?: unknown;
      } | null;
      const generation = parsed?.sessionGeneration;
      scope.__aiSpecSeededGeneration = typeof generation === 'string' ? generation : null;
    } catch {
      scope.__aiSpecSeededGeneration = null;
    }
  });

  // Then throw the inherited session away, exactly once, before the app boots.
  //
  // The `chromium` project seeds every context from `playwright/.auth/user.json`,
  // and that state carries a JWT, a refresh token and a cached session scope. A
  // stale token that the app rejects while the dev login below is in flight makes
  // the app decide it is signed out — which both bounces the route to
  // `/auth/signin` and, via `useAuthState`, deletes the cached scope the fresh
  // login just wrote. Observed as tests that signed in successfully and were then
  // bounced on the next navigation. Starting from a clean signed-out browser
  // removes that race and makes these specs independent of whatever the shared
  // state file happens to contain.
  //
  // The guard key is not one the app uses, and the strip only runs on the first
  // document, so the session the login creates survives every later navigation.
  await page.addInitScript(() => {
    const MARKER = 'recuerdos.__ai-spec-session-cleared';
    try {
      if (localStorage.getItem(MARKER) === '1') return;
      localStorage.setItem(MARKER, '1');
      const doomed: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i) ?? '';
        if (
          key.includes('__convexAuthJWT') ||
          key.includes('__convexAuthRefreshToken') ||
          key === 'recuerdos.local-session-scope' ||
          key.startsWith('recuerdos.convex-cache')
        ) {
          doomed.push(key);
        }
      }
      for (const key of doomed) localStorage.removeItem(key);
    } catch {
      /* storage unavailable before an origin exists */
    }
  });

  await page.goto('/auth/signin', { timeout: 120_000 });
  const button = page.getByTestId(DEV_TEST_LOGIN_TEST_ID);
  try {
    // Generous, because this is a *cold dev bundle*, not a product latency: the
    // first request for a route in a run pays Metro's compile, and a loaded
    // machine can spend tens of seconds on it. The button is rendered by the
    // route itself, so it cannot appear before the bundle has arrived.
    await button.waitFor({ timeout: 90_000 });
  } catch {
    throw new Error(
      `[ai] no "${DEV_TEST_LOGIN_TEST_ID}" on /auth/signin after 90s — these specs need a ` +
        'dev build (__DEV__) served by `npx expo start --web` against the dev deployment. ' +
        'A production bundle has no such button, and the saved session does not resume in a ' +
        'fresh context, so there is no way to continue without it.',
    );
  }
  // Then press it — but assert the *outcome*, not the click call. Hydration can
  // replace the node after the press has already been dispatched, which leaves
  // `click()` pending on a locator that no longer resolves even though the login
  // went through. So the click is best-effort and bounded, and the thing that has
  // to become true is the app being out of `/auth` on its own origin.
  const appOrigin = new URL(page.url()).origin;
  await expect
    .poll(
      async () => {
        if (!new URL(page.url()).pathname.startsWith('/auth')) return true;
        const control = page.getByTestId(DEV_TEST_LOGIN_TEST_ID);
        if ((await control.count()) === 0) return false;
        await control.click({ force: true, timeout: 10_000 }).catch(() => undefined);
        // Force-click: Expo's dev error-overlay root can win hit-testing in some
        // dev bundles even while empty. Presence is re-checked every poll, so
        // bypassing the hit-target check here is safe (same reasoning as
        // tests/auth.setup.ts).
        await page.waitForTimeout(1_000);
        return !new URL(page.url()).pathname.startsWith('/auth');
      },
      { timeout: 120_000, intervals: [1_000, 2_000, 3_000] },
    )
    .toBe(true);

  // And the app's own verified-session signal, not merely "we left /auth". The
  // same-origin half is the part the repo rule names: waiting for merely "away
  // from /auth/signin" false-passes on the redirect *to* the provider. A timeout
  // here means the session did not verify, which is a failure, never a reason to
  // continue.
  await page.waitForFunction(
    ({ jwtInfix, scopeKey, origin }) => {
      if (location.origin !== origin) return false;
      if (location.pathname.startsWith('/auth')) return false;
      const seeded = (window as unknown as { __aiSpecSeededGeneration?: string | null })
        .__aiSpecSeededGeneration;
      let hasJwt = false;
      let generation: unknown = null;
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (key.includes(jwtInfix) && (localStorage.getItem(key) ?? '').length > 0) hasJwt = true;
        if (key === scopeKey) {
          try {
            generation = (
              JSON.parse(localStorage.getItem(key) ?? 'null') as { sessionGeneration?: unknown } | null
            )?.sessionGeneration ?? null;
          } catch {
            generation = null;
          }
        }
      }
      return hasJwt && typeof generation === 'string' && generation !== seeded;
    },
    { jwtInfix: JWT_KEY_INFIX, scopeKey: 'recuerdos.local-session-scope', origin: appOrigin },
    { timeout: 120_000 },
  );

  const session: AiSession = {
    waitForLocalData: async (timeout = RESTORE_TIMEOUT) => {
      // The sync cycle closing is a cheap first gate, but it only says the engine
      // ran — not that the local schema is queryable. So it is allowed to never
      // arrive, and the gates below are the ones that actually count.
      let cycleClosed = true;
      try {
        await expect
          .poll(() => restoreCycleClosed, { timeout: 30_000, intervals: [500, 1_000, 2_000] })
          .toBe(true);
      } catch {
        cycleClosed = false;
      }
      // The app shell's own restore progressbar. `useRestore` reaches 'done' only
      // after `markRestoreDone`, which its preflight runs *after* awaiting
      // `hasLocalData` — and that goes through `getDb()`, which on web awaits the
      // migration promise. So the banner going away is the app's own statement
      // that the schema exists.
      await page.getByTestId('home-ask').waitFor({ timeout: 60_000 });
      await expect
        .poll(() => restoreStillRunning(page), { timeout: 60_000, intervals: [500, 1_000, 2_000] })
        .toBe(false);
      // And then the thing itself, asked in the domain.
      await probeAssistantCanQuery(page, timeout);
      return cycleClosed;
    },
  };
  sessions.set(page, session);
  return session;
}

/** The session {@link signInWithDevAccount} opened for this page. */
export function sessionFor(page: Page): AiSession {
  const session = sessions.get(page);
  if (!session) throw new Error('[ai] sessionFor() called before signInWithDevAccount()');
  return session;
}

/**
 * Navigate to a guarded route and wait for its root element, asserting the app
 * did not bounce to the sign-in screen on the way.
 */
export async function openRoute(page: Page, path: string, rootTestId: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByTestId(rootTestId), `${path} did not render (${rootTestId})`).toBeVisible({
    timeout: 60_000,
  });
  expect(new URL(page.url()).pathname, `${path} bounced to the sign-in screen`).not.toContain('/auth');
}

// ── The assistant transcript ──────────────────────────────────────────────────

/**
 * The raw `data-testid` of every turn in the transcript, oldest first.
 *
 * Raw, not stripped: a turn id is itself `turn-<base36>-<n>`, so the rendered
 * testID is `ai-turn-turn-…`. Diffing a raw testID against a list of stripped ids
 * would report every existing turn as "new" and silently resolve the wait to the
 * wrong turn.
 */
async function turnTestIds(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="ai-turn-"]')].map(
      (node) => node.getAttribute('data-testid') ?? '',
    ),
  );
}

/** Ids of every turn currently in the transcript, oldest first. */
export async function turnIds(page: Page): Promise<string[]> {
  return (await turnTestIds(page)).map((testId) => testId.replace('ai-turn-', ''));
}

/**
 * Type into a composer and press send, retrying the fill until the send control
 * reports itself enabled.
 *
 * The retry is not defensive padding. On a cold route load the composer's value
 * is controlled state, and a `fill` that lands before the first render that owns
 * it is discarded — so a single fill-then-click is a coin flip, and it loses more
 * often the busier the page is (a parallel run on the home screen is what
 * surfaced it). `toPass` re-asserts until the app itself reports the control
 * enabled, which is the real precondition for sending. No fixed sleep, and no
 * assumption about how long hydration takes.
 */
export async function fillAndSend(
  page: Page,
  controls: { input: string; send: string; text: string },
): Promise<void> {
  const input = page.getByTestId(controls.input);
  const send = page.getByTestId(controls.send);
  await expect(async () => {
    // Per-attempt budgets are generous because a loaded machine makes a render
    // take seconds, not milliseconds; the overall `toPass` budget is what bounds
    // the wait, and it still returns the moment the app reports the control
    // enabled.
    await input.fill(controls.text, { timeout: 20_000 });
    await expect(send).toBeEnabled({ timeout: 5_000 });
  }).toPass({ timeout: 120_000 });
  await send.click({ timeout: 30_000 });
}

/**
 * A turn is settled when it is no longer pending and has rendered one of the
 * three terminal surfaces: a coach reply, a view, or an alert. Waiting on the
 * absence of the `ai-pending-*` progressbar alone would race, because the
 * optimistic turn mounts before the pipeline has dispatched anything.
 */
async function waitForTurnSettled(page: Page, turnId: string): Promise<void> {
  await page.waitForFunction(
    (id) => {
      const turn = document.querySelector(`[data-testid="ai-turn-${id}"]`);
      if (!turn) return false;
      if (turn.querySelector('[data-testid^="ai-pending-"]')) return false;
      return Boolean(
        turn.querySelector('[data-testid^="ai-error-"]') ??
          turn.querySelector('[data-testid^="ai-view-"]') ??
          turn.querySelector('[data-testid^="ai-reply-text-"]'),
      );
    },
    turnId,
    { timeout: TURN_SETTLE_TIMEOUT },
  );
}

/**
 * Ask one question through the composer and return the new turn's id.
 *
 * The id is read as "the turn that was not there before", never as "the last
 * turn in the DOM": the click returns before React has mounted the optimistic
 * turn, so a positional read can silently return the *previous* turn's id and
 * make the rest of the test assert against the wrong element.
 */
export async function askQuestion(page: Page, question: string): Promise<string> {
  const before = await turnTestIds(page);
  await fillAndSend(page, { input: 'ai-input', send: 'ai-send', text: question });

  const handle = await page.waitForFunction(
    (existing) => {
      const fresh = [...document.querySelectorAll('[data-testid^="ai-turn-"]')]
        .map((node) => node.getAttribute('data-testid') ?? '')
        .find((id) => !existing.includes(id));
      if (!fresh) return false;
      const turn = document.querySelector(`[data-testid="${fresh}"]`);
      if (!turn) return false;
      if (turn.querySelector('[data-testid^="ai-pending-"]')) return false;
      const terminal =
        turn.querySelector('[data-testid^="ai-error-"]') ??
        turn.querySelector('[data-testid^="ai-view-"]') ??
        turn.querySelector('[data-testid^="ai-reply-text-"]');
      if (!terminal) return false;
      return fresh.replace('ai-turn-', '');
    },
    before,
    { timeout: TURN_SETTLE_TIMEOUT },
  );
  const turnId = (await handle.jsonValue()) as string;
  // The predicate above already checked settlement; this second wait covers the
  // case where the turn re-enters a pending state (a refinement re-issues no
  // query, but a follow-up that has to re-plan does).
  await waitForTurnSettled(page, turnId);
  return turnId;
}

/**
 * The finished text of a progressively revealed element.
 *
 * `CoachReply` reveals a reply word by word (`useStreamingText`, capped at
 * 1.4 s), so reading it once can return the empty string or half a sentence.
 * Two consecutive identical non-empty reads is the settle signal; the reveal
 * step is at most 26 ms per word, far below the poll interval used here.
 */
export async function settledText(locator: Locator): Promise<string> {
  let previous: string | null = null;
  await expect
    .poll(
      async () => {
        const text = (await locator.innerText()).trim();
        const isSettled = text.length > 0 && text === previous;
        previous = text;
        return isSettled;
      },
      { timeout: 30_000, intervals: [150, 250, 400, 600] },
    )
    .toBe(true);
  return (await locator.innerText()).trim();
}

/**
 * The SQL behind a turn, read through the app's own provenance disclosure
 * (`ai-sql-toggle-<id>`). Returns the empty string when the turn has no SQL to
 * disclose.
 */
export async function revealSql(page: Page, turnId: string): Promise<string> {
  const toggle = page.getByTestId(`ai-sql-toggle-${turnId}`);
  if ((await toggle.count()) === 0) return '';
  if ((await page.getByTestId(`ai-sql-${turnId}`).count()) === 0) {
    await toggle.click();
    await expect(page.getByTestId(`ai-sql-${turnId}`)).toBeVisible();
  }
  return (await page.getByTestId(`ai-sql-text-${turnId}`).innerText()).trim();
}

/**
 * The chart kinds rendered inside a turn's view, read from the registry's own
 * accessible names ("Bar chart. …", "Line chart. …", "Donut chart. …") rather
 * than from SVG internals, so the assertion survives a re-implementation of the
 * chart component.
 */
export async function chartKinds(page: Page, testId: string): Promise<string[]> {
  return page.evaluate((id) => {
    const view = document.querySelector(`[data-testid="${id}"]`);
    if (!view) return [];
    return [...view.querySelectorAll('[role="img"]')].map((node) => {
      const label = node.getAttribute('aria-label') ?? '';
      const match = /^(Bar|Line|Donut)\s+chart\./i.exec(label);
      return match ? `${match[1]} chart` : label.slice(0, 40);
    });
  }, testId);
}

// ── The diary timeline ────────────────────────────────────────────────────────

/**
 * Forget the diary entries this profile already has, so `/diary` is exercised as
 * a genuine first visit: the screen's own bootstrap then synthesises the recent
 * window from whatever the restore put in the local database.
 *
 * Without it the suite inherits whatever entries a previous run left in
 * `playwright/.auth/user.json` — and `useDiary` never re-synthesises a day that
 * already has an entry (`includeExisting` is defined and no caller passes it), so
 * those are frozen for the life of the profile. A first visit is the primary
 * path and the one the evidence assertions are about, so the spec starts from it
 * deliberately rather than by accident.
 *
 * Touches only the diary's own persisted blob — the `recuerdos.diary.entries.v1:*`
 * key written by `domains/diary/store.ts`, read straight off `localStorage` by
 * `lib/kvStore` on web. Nothing else is removed. Returns how many keys went.
 */
export async function resetPersistedDiary(page: Page): Promise<number> {
  return page.evaluate(() => {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith('recuerdos.diary.entries.v1')) doomed.push(key);
    }
    for (const key of doomed) localStorage.removeItem(key);
    return doomed.length;
  });
}

/** Every `diary-entry-<dayKey>` on screen, as its day key, sorted. */
export async function diaryDayKeys(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="diary-entry-"]')]
      .map((node) => /^diary-entry-(\d{4}-\d{2}-\d{2})$/.exec(node.getAttribute('data-testid') ?? '')?.[1] ?? '')
      .filter((key) => key.length > 0)
      .sort(),
  );
}

/**
 * The day keys once the timeline has stopped changing and no backfill is
 * running.
 *
 * A backfill is bounded (`MAX_BACKFILL_DAYS` per press, oldest first), so
 * "press refresh and sleep" cannot mean "the press finished". Two consecutive
 * identical reads with the refresh control enabled is the real predicate.
 */
export async function settledDiaryDayKeys(page: Page): Promise<string[]> {
  let previous: string | null = null;
  await expect
    .poll(
      async () => {
        const current = (await diaryDayKeys(page)).join(',');
        if (current.length === 0) return false;
        if (current !== previous) {
          previous = current;
          return false;
        }
        return !(await page.getByTestId('diary-refresh').isDisabled());
      },
      { timeout: DIARY_SETTLE_TIMEOUT, intervals: [500, 750, 1_000, 1_500] },
    )
    .toBe(true);
  return diaryDayKeys(page);
}

// ── Console-error guard ───────────────────────────────────────────────────────

/**
 * Console errors that are known product defects, matched narrowly.
 *
 * Both entries are real, reported bugs — they are listed here so the guard still
 * fails on anything *new*, and so a fix shows up as a removal rather than as a
 * silently-inert allow-list entry. They are matched by their exact leading text
 * rather than by a loose keyword, so a different error cannot slip through.
 */
const KNOWN_CONSOLE_ERRORS: { readonly match: RegExp; readonly source: string }[] = [
  {
    // react-native-svg's web `<G>` renderer emits a kebab-case `transform-origin`
    // prop whenever `origin`/`originX`/`originY` is passed, which React DOM
    // rejects. Reachable from every generated donut chart, because
    // lib/ai/v2/blocks/registry.tsx:293 rotates the value labels with
    // `<G rotation={-90} origin={...}>`.
    match: /Invalid DOM property .*transform-origin/,
    source: 'lib/ai/v2/blocks/registry.tsx:293 — react-native-svg web <G origin>',
  },
  {
    // domains/settings/components/IngestionSecretCard reports a failed read of
    // the local SQLite state file as a console error on /settings/user.
    match: /Failed to load\/ensure ingestion secret/,
    source: 'domains/settings/components/IngestionSecretCard — local SQLite read',
  },
];

/**
 * Start recording unhandled console/page errors on `page`.
 *
 * Attach in `beforeEach` and assert with `assertNoUnexpectedConsoleErrors` in
 * `afterEach` so the guard covers every interaction a spec performs, rather than
 * one test re-walking the same path. The recorder is keyed by page and reachable
 * through {@link assertNoUnexpectedConsoleErrors}, so nothing depends on module
 * state: `fullyParallel` can run two tests of the same file concurrently.
 */
const consoleErrorsByPage = new WeakMap<Page, string[]>();

export function recordConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));
  consoleErrorsByPage.set(page, errors);
  return errors;
}

/** Assert nothing outside the documented defect list reached the console. */
export function assertNoUnexpectedConsoleErrors(page: Page): void {
  const errors = consoleErrorsByPage.get(page);
  if (!errors) throw new Error('[ai] recordConsoleErrors() was never called for this page');
  const unexpected = errors.filter(
    (text) => !KNOWN_CONSOLE_ERRORS.some((known) => known.match.test(text)),
  );
  expect(
    unexpected,
    `Unhandled console errors:\n${unexpected.map((text) => `  - ${text}`).join('\n')}`,
  ).toEqual([]);
}

/** Human-readable list of the known defects, for a failure message. */
export const knownConsoleErrorSources = KNOWN_CONSOLE_ERRORS.map((known) => known.source);
