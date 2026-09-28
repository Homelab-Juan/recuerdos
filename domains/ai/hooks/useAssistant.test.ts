import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChatTurn, ConversationAction, Conversation } from './conversationState';

/**
 * The turn pipeline, with the only two things it cannot do without — a
 * conversation and a guarded query — scripted underneath. Everything asserted
 * here is the routing decision the user made: what came back, who said it, and
 * what the next turn inherited.
 */

// ── Scripted doubles ──────────────────────────────────────────────────────────

const state = vi.hoisted(() => ({
  queries: [] as string[],
  /** Keyed by a substring of the SQL, so each test declares only what it needs. */
  rows: [] as { match: string; rows: unknown[] }[],
  notes: [] as { text: string; kind: string; tags: string[] }[],
  /** Profile facts the coaching layer is allowed to cite. */
  workouts: [{ day: '2026-03-09', seconds: 2700 }, { day: '2026-03-02', seconds: 1800 }],
  spend: [] as { day: string; total: number }[],
  failFor: null as string | null,
  accounts: [{ id: 'account-1', userId: 'user-1', name: 'Cash', currency: 'EUR', currentBalance: 100 }],
  categories: [{ id: 'category-1', userId: 'user-1', name: 'Food' }],
}));

vi.mock('@/lib/auth', () => ({
  useAuthState: () => ({ userId: 'user-1' as never, isLoading: false, isAuthenticated: true, isSignedOut: false }),
}));

vi.mock('@/lib/repositories/finance/accountRepository', () => ({
  accountRepository: { list: vi.fn(async (userId: string) => state.accounts.filter((account) => account.userId === userId)) },
}));
vi.mock('@/lib/repositories/finance/categoryRepository', () => ({
  categoryRepository: { list: vi.fn(async (userId: string) => state.categories.filter((category) => category.userId === userId)) },
}));
vi.mock('@/lib/repositories/finance/transactionRepository', () => ({
  transactionRepository: { create: vi.fn(async () => ({ id: 'transaction-1' })) },
}));
vi.mock('@/lib/repositories/fitness/workoutRepository', () => ({
  workoutRepository: {
    importWorkout: vi.fn(async (_userId: string, data: { name: string; dayKey: string }) => ({ data: { id: 'workout-1', ...data } })),
    listWorkouts: vi.fn(async () => []),
  },
}));

vi.mock('@/lib/kvStore', () => ({
  getItem: vi.fn(() => undefined),
  setItem: vi.fn(() => true),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));

vi.mock('@/lib/ai/v2/sql/execute', () => ({
  runAssistantQuery: vi.fn(async (sql: string) => {
    state.queries.push(sql);
    if (state.failFor && sql.includes(state.failFor)) {
      return { ok: false, code: 'sql_error', message: 'Query failed.', sql, truncated: false, durationMs: 1 };
    }
    const script = state.rows.find((entry) => sql.includes(entry.match));
    return {
      ok: true,
      rows: script?.rows ?? [],
      sql,
      truncated: false,
      durationMs: 1,
    };
  }),
}));

vi.mock('@/lib/ai/v2/conversation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/v2/conversation')>();
  return {
    ...actual,
    // The profile is the only database-backed part of a coaching turn, and it is
    // not what these tests are about.
    buildUserProfile: vi.fn(async (userId: string) => ({
      userId,
      builtAt: '2026-03-10T20:15:00.000Z',
      facts: {
        workoutsLast30Days: state.workouts.length,
        avgWorkoutMinutes: 37.5,
        daysSinceLastWorkout: 1,
        weekendSessions: 1,
        strengthGapDays: null,
        todayWorkouts: 1,
        avgDailySpend: null,
        topCategory: null,
        topCategoryShare: null,
        weightKg: null,
        weightDeltaKg: null,
        todaySpend: null,
        avgSteps: null,
        todaySteps: null,
      },
      missing: [],
      failed: [],
    })),
    recallNotes: vi.fn(async () => []),
    rememberNote: vi.fn(async (_userId: string, note: { text: string; kind: string; tags: string[] }) => {
      state.notes.push(note);
      return { id: 'n1', createdAt: '2026-03-10T20:15:00.000Z', ...note };
    }),
  };
});

const { askQuestion, conversationReducer, initialConversation } = await import('./useAssistant');
const { t } = await import('@/i18n');

// ── Harness ───────────────────────────────────────────────────────────────────

const NOW = new Date('2026-03-10T20:15:00.000Z');

/** Runs a turn through the real reducer, the way the hook does. */
async function run(
  question: string,
  history: ChatTurn[] = [],
): Promise<{ turn: ChatTurn; conversation: Conversation; state: Conversation }> {
  const state0: Conversation = { ...initialConversation, turns: history };
  const actions: ConversationAction[] = [];
  const dispatch = (action: ConversationAction) => {
    actions.push(action);
    Object.assign(state0, conversationReducer(state0, action));
  };

  await askQuestion(question, { userId: 'user-1' as never, now: NOW, history }, { dispatch });
  const turn = state0.turns[state0.turns.length - 1]!;
  return { turn, conversation: state0, state: state0 };
}

/** A provider that answers with a fixed statement, the way a model would. */
function modelProvider(sql: string, id = 'llama-rn') {
  return {
    id,
    label: 'Qwen2.5 3B',
    available: true,
    async generateQuery() {
      return { sql };
    },
  };
}

beforeEach(() => {
  state.queries.length = 0;
  state.rows.length = 0;
  state.notes.length = 0;
  state.failFor = null;
  state.workouts = [{ day: '2026-03-09', seconds: 2700 }, { day: '2026-03-02', seconds: 1800 }];
  state.spend.length = 0;
  state.accounts = [{ id: 'account-1', userId: 'user-1', name: 'Cash', currency: 'EUR', currentBalance: 100 }];
  state.categories = [{ id: 'category-1', userId: 'user-1', name: 'Food' }];
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('askQuestion — routing through both layers', () => {
  it('answers an analytical question with a view and no coach prose', async () => {
    state.rows.push({ match: 'finance_transactions', rows: [{ total: 320, count: 4 }] });
    const { turn } = await run('How much did I spend this week?');

    expect(turn.kind).toBe('data');
    expect(turn.reply).toBeUndefined();
    expect(turn.spec).toBeDefined();
    expect(turn.sql).toContain('finance_transactions');
    expect(turn.status).toBe('idle');
    expect(turn.error).toBeUndefined();
    // The planner answered, so the indicator says the local rules did.
    expect(turn.engine).toEqual({ kind: 'rules', id: 'rules', label: t('ai.engine_rules') });
    expect(turn.source).toBe('rules');
  });

  it('lets a number win over a greeting on the front of the sentence', async () => {
    state.rows.push({ match: 'finance_transactions', rows: [{ total: 320, count: 4 }] });
    const { turn } = await run('Hey, how much did I spend this week?');

    expect(turn.kind).toBe('data');
    expect(turn.spec).toBeDefined();
    expect(turn.reply).toBeUndefined();
  });

  it('answers a planning request with the coach and never touches the database', async () => {
    const { turn } = await run('I want to work out today');

    expect(turn.kind).toBe('coaching');
    expect(turn.status).toBe('idle');
    expect(turn.reply).toBeTruthy();
    expect(turn.replyFacts).toEqual(['avgWorkoutMinutes']);
    // No view, and no query: coaching is not a data turn in disguise.
    expect(turn.spec).toBeUndefined();
    expect(turn.sql).toBeUndefined();
    expect(state.queries).toHaveLength(0);
    // The reply is mirrored into `answer` so compact surfaces still show it.
    expect(turn.answer).toBe(turn.reply);
    expect(turn.suggestions?.length).toBeGreaterThan(0);
  });

  it('keeps the user profile as supporting detail, not as the answer', async () => {
    const { turn } = await run('I feel tired');
    // The reply cites at most a couple of facts, and as keys: the surface decides
    // how small to render them, and nothing new is stated as a claim.
    expect(turn.replyFacts).toEqual(['workoutsLast30Days']);
    expect(turn.reply).not.toContain('workoutsLast30Days');
    expect(turn.reply).toContain('2');
  });

  it('remembers what the user volunteered about their body', async () => {
    await run('my knee hurts');
    expect(state.notes).toHaveLength(1);
    expect(state.notes[0]?.tags).toContain('knee');
  });

  it('stores nothing for a turn with no disclosure in it', async () => {
    await run('How much did I spend this week?');
    expect(state.notes).toHaveLength(0);
  });
});

describe('askQuestion — follow-ups', () => {
  it('gives a follow-up both an acknowledgement and a view', async () => {
    state.rows.push({ match: 'finance_categories', rows: [{ category: 'Groceries', total: 200, count: 3 }] });
    const first = await run('How much did I spend this week?');
    const second = await run('And by category?', first.state.turns);

    expect(second.turn.kind).toBe('mixed');
    expect(second.turn.reply).toContain('by category');
    expect(second.turn.spec).toBeDefined();
    // The regrouping went through the matching intent, so the query really joins
    // the category table rather than relabelling the old result.
    expect(second.turn.sql).toContain('finance_categories');
    expect(second.turn.followUp?.transforms).toContain('byCategory');
  });

  it('swaps the window of the previous question rather than inventing a new one', async () => {
    const first = await run('How much did I spend this week?');
    const second = await run('what about last month?', first.state.turns);

    expect(second.turn.status).toBe('idle');
    expect(second.turn.sql).toContain('2026-02-01');
    expect(second.turn.followUp?.transforms).toContain('timeframe');
  });

  it('does not let a fresh subject inherit the previous query', async () => {
    const first = await run('How much did I spend this week?');
    state.queries.length = 0;
    state.rows.push({ match: 'health_events', rows: [{ day: '2026-03-09', total: 8200 }] });
    const second = await run('How many steps this week', first.state.turns);

    expect(second.turn.sql).toContain('health_events');
    expect(second.turn.followUp).toBeUndefined();
  });

  it('never offers the question it just answered as a chip', async () => {
    const { turn } = await run('How much did I spend this week?');
    const labels = (turn.suggestions ?? []).map((chip) => chip.label);
    expect(labels).not.toContain('How much did I spend this week?');
  });

  it('never resolves a follow-up against a coaching turn', async () => {
    const coaching = await run('I feel tired');
    state.queries.length = 0;
    const second = await run('And by category?', coaching.state.turns);
    // There is no previous data turn, so this is a fresh question, not a refinement.
    expect(second.turn.followUp).toBeUndefined();
  });
});

describe('askQuestion — failures stay honest', () => {
  it('reports a query failure in place, keeping the acknowledgement', async () => {
    state.rows.push({ match: 'finance_transactions', rows: [{ total: 320, count: 4 }] });
    const first = await run('How much did I spend this week?');
    state.failFor = 'finance_categories';
    const second = await run('And by category?', first.state.turns);

    expect(second.turn.status).toBe('error');
    expect(second.turn.error).toBe('Query failed.');
    expect(second.turn.reply).toBeTruthy();
    expect(second.turn.spec).toBeUndefined();
  });

  it('says it could not match rather than running an empty query', async () => {
    const { turn } = await run('qwertyuiop asdfghjkl');
    expect(turn.status).toBe('error');
    expect(turn.error).toBe(t('ai.no_match'));
    // Nothing was executed: `rulesOnlyProvider` answers with an empty statement.
    expect(state.queries).toHaveLength(0);
    expect(turn.engine?.kind).toBe('unavailable');
  });

  it('credits the model that wrote the query, not the rules', async () => {
    const modelSql = "SELECT 'llama-rn' AS engine, day_key AS day, 12 AS amount FROM finance_transactions WHERE user_id = 'user-1'";
    state.rows.push({ match: "'llama-rn' AS engine", rows: [{ engine: 'llama-rn', day: '2026-03-09', amount: 12 }] });

    const state0: Conversation = { ...initialConversation, turns: [] };
    await askQuestion(
      'what is the vibe of my portfolio',
      { userId: 'user-1' as never, now: NOW, provider: modelProvider(modelSql) },
      { dispatch: (action) => Object.assign(state0, conversationReducer(state0, action)) },
    );

    const turn = state0.turns[0]!;
    expect(turn.status).toBe('idle');
    expect(turn.sql).toContain('llama-rn');
    expect(turn.source).toBe('model');
    // The indicator names the engine that actually produced the view.
    expect(turn.engine).toEqual({ kind: 'localModel', id: 'llama-rn', label: t('ai.engine_local_model') });
  });

  it('does not run a statement the model made up out of thin air', async () => {
    const state0: Conversation = { ...initialConversation, turns: [] };
    await askQuestion(
      'what is the vibe of my portfolio',
      { userId: 'user-1' as never, now: NOW, provider: modelProvider('   ') },
      { dispatch: (action) => Object.assign(state0, conversationReducer(state0, action)) },
    );

    const turn = state0.turns[0]!;
    expect(turn.status).toBe('error');
    expect(state.queries).toHaveLength(0);
    // The model was asked and gave nothing: it keeps the credit for being the
    // engine, and carries the reason it produced no view.
    expect(turn.engine?.kind).toBe('localModel');
    expect(turn.engine?.reason).toBe(t('ai.engine_no_model_answer'));
  });

  it('labels the turn as unavailable when no engine could answer', async () => {
    const { turn } = await run('qwertyuiop asdfghjkl');
    expect(turn.engine?.reason).toBe(t('ai.engine_no_model_answer'));
  });
});

describe('askQuestion — validated tools', () => {
  it('returns a transaction proposal without writing before confirmation', async () => {
    const provider = {
      ...modelProvider(''),
      async generateText() {
        return '[TOOL_CALL]{"name":"addTransaction","arguments":{"amount":5,"category":"Food","description":"Coffee","type":"expense"}}[/TOOL_CALL]';
      },
    };
    const state0: Conversation = { ...initialConversation, turns: [] };
    await askQuestion(
      'Add an expense of 5 for coffee in Food',
      { userId: 'user-1' as never, now: NOW, provider },
      { dispatch: (action) => Object.assign(state0, conversationReducer(state0, action)) },
    );

    const turn = state0.turns[0]!;
    expect(turn.toolProposal).toMatchObject({
      name: 'addTransaction',
      kind: 'transaction',
      values: { amount: 5, categoryName: 'Food', accountName: 'Cash', description: 'Coffee' },
    });
    const { transactionRepository } = await import('@/lib/repositories/finance/transactionRepository');
    expect(transactionRepository.create).not.toHaveBeenCalled();
    expect(state.queries).toHaveLength(0);
  });

});
