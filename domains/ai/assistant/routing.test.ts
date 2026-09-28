import { describe, expect, it } from 'vitest';

import { canReuseSqlDirectly, routeTurn } from './routing';

/** Injected clock, so "how was my day" and every window are deterministic. */
const NOW = new Date('2026-03-10T20:15:00.000Z');

const TREND_SQL =
  "SELECT day_key, SUM(ABS(amount)) AS total FROM finance_transactions WHERE user_id = 'u1' AND day_key >= '2026-03-02' AND day_key < '2026-03-09' GROUP BY day_key ORDER BY day_key";

const HISTORY = [{ question: 'How much did I spend this week', sql: TREND_SQL, intentKind: 'spendTrend' }];

function route(question: string, history = HISTORY) {
  return routeTurn({ question, history, now: NOW, locale: 'es-ES' });
}

describe('routing — precedence', () => {
  it('gives an analytical question to the data planner even with a greeting on the front', () => {
    const result = route('Hi, how much did I spend this week?');
    expect(result.kind).toBe('data');
    expect(result.intent).toBeNull();
    // Verbatim: a turn that is not a follow-up must not inherit the previous one.
    expect(result.dataQuestion).toBe('Hi, how much did I spend this week?');
  });

  it('routes a planning request to the coach', () => {
    const result = route('I want to work out today');
    expect(result.kind).toBe('coaching');
    expect(result.wantsReply).toBe(true);
    expect(result.intent?.kind).toBe('planRequest');
    expect(result.intent?.slots.activity).toBe('other');
  });

  it('routes a mood and a review to the coach, not to a chart', () => {
    expect(route('I feel tired').intent?.kind).toBe('motivation');
    expect(route('How was my day?').intent?.kind).toBe('reflection');
    expect(route('my knee hurts').intent?.slots.bodyPart).toBe('knee');
  });

  it('leaves a hard analytical question to the planner even with a planning word in it', () => {
    // "want to" would otherwise claim it; the number is what the user wants.
    const result = route('I want to know how much I spent this week');
    expect(result.kind).toBe('data');
    expect(result.wantsReply).toBe(false);
  });
});

describe('routing — follow-ups', () => {
  it('resolves a follow-up against the previous data turn and asks for both', () => {
    const result = route('And by category?');
    expect(result.kind).toBe('mixed');
    expect(result.wantsReply).toBe(true);
    expect(result.dataQuestion).toBe('How much did I spend by category');
    expect(result.intent?.kind).toBe('followUp');
    // The reply echoes what was understood, so the user can correct it.
    expect(result.intent?.slots.resolvedQuestion).toBe('How much did I spend by category');
  });

  it('swaps the window and reuses the previous query when the grain is unchanged', () => {
    const result = route('and last month?');
    expect(result.kind).toBe('mixed');
    expect(result.followUp?.transforms).toContain('timeframe');
    expect(result.reuseSql).toBeTruthy();
    expect(result.reuseSql).not.toBe(TREND_SQL);
    // canReuseSqlDirectly gates it: a window swap keeps the previous shape.
    expect(canReuseSqlDirectly(result.followUp)).toBe(true);
  });

  it('does not reuse a query when a regrouping changes its grain', () => {
    // Carries both the join and `day_key`, so the byDay transform is expressible
    // and the only reason to refuse the rewrite is the grain it would change.
    const categoryHistory = [
      {
        question: 'spending by category this week',
        sql: "SELECT t.day_key, c.name AS category FROM finance_transactions t LEFT JOIN finance_categories c ON c.id = t.category_id WHERE t.user_id = 'u1' AND t.day_key >= '2026-03-02' AND t.day_key < '2026-03-09' GROUP BY category ORDER BY t.day_key",
        intentKind: 'spendByCategory',
      },
    ];
    const result = route('and by day?', categoryHistory);
    expect(result.followUp?.transforms).toContain('byDay');
    expect(result.followUp?.sqlTransforms).toContain('byDay');
    expect(result.reuseSql).toContain('GROUP BY day_key');
    // Re-planning is what keeps the right spec builder on the new grain.
    expect(canReuseSqlDirectly(result.followUp)).toBe(false);
  });

  it('does not borrow the previous question for a turn with a fresh subject', () => {
    // The resolver would compose "spend this week how many steps" and hand back
    // the spending SQL. A turn that is not a follow-up keeps its own words.
    const result = route('How many steps this week');
    expect(result.kind).toBe('data');
    expect(result.dataQuestion).toBe('How many steps this week');
    expect(result.followUp).toBeNull();
    expect(result.reuseSql).toBeUndefined();
  });

  it('has nothing to inherit without history', () => {
    const result = route('And by category?', []);
    expect(result.kind).toBe('data');
    expect(result.dataQuestion).toBe('And by category?');
    expect(result.wantsReply).toBe(false);
  });

  it('tolerates a missing history array', () => {
    const result = routeTurn({ question: 'Hey', history: undefined as never, now: NOW });
    expect(result.kind).toBe('coaching');
  });
});

describe('routing — reuse safety', () => {
  it('refuses reuse without a follow-up record', () => {
    expect(canReuseSqlDirectly(null)).toBe(false);
    expect(
      canReuseSqlDirectly({ isFollowUp: true, transforms: [], sqlTransforms: [], sourceTurnIndex: 0, reusedSql: false }),
    ).toBe(false);
  });

  it('allows a top-N swap, which only truncates rows', () => {
    expect(
      canReuseSqlDirectly({
        isFollowUp: true,
        transforms: ['topN'],
        sqlTransforms: ['topN'],
        sourceTurnIndex: 0,
        reusedSql: true,
      }),
    ).toBe(true);
  });
});
