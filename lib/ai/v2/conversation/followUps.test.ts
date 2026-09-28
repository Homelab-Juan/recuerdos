import { describe, expect, it } from 'vitest';

import { guardReadQuery } from '../sql/guard';
import {
  FOLLOW_UP_MAX_WORDS,
  type ConversationTurn,
  looksLikeFollowUp,
  resolveFollowUp,
} from './followUps';

const NOW = new Date('2026-09-28T12:00:00.000Z'); // a Monday

/** The planner's spendTrend SQL for "this week", verbatim in shape. */
const SPEND_TREND_SQL =
  "SELECT day_key AS bucket, COALESCE(SUM(ABS(amount)), 0) AS total, COUNT(*) AS count " +
  "FROM finance_transactions " +
  "WHERE user_id = 'user-1' AND kind = 'expense' " +
  "AND day_key >= '2026-09-28' AND day_key < '2026-10-05' " +
  'GROUP BY day_key ' +
  'ORDER BY bucket';

const SPEND_BY_CATEGORY_SQL =
  "SELECT COALESCE(c.name, 'Uncategorised') AS category, COALESCE(SUM(ABS(t.amount)), 0) AS total, COUNT(*) AS count " +
  'FROM finance_transactions t ' +
  'LEFT JOIN finance_categories c ON COALESCE(c.convex_id, CAST(c.id AS TEXT)) = t.category_id AND c.user_id = t.user_id ' +
  "WHERE t.user_id = 'user-1' AND t.kind = 'expense' " +
  "AND t.day_key >= '2026-09-28' AND t.day_key < '2026-10-05' " +
  'GROUP BY category ' +
  'ORDER BY total DESC';

/** The planner's largestExpenses SQL: ranked, so a top-N is meaningful. */
const RANKED_SQL =
  "SELECT t.day_key AS date, COALESCE(NULLIF(t.name, ''), c.name, 'Transaction') AS name, " +
  "COALESCE(c.name, 'Uncategorised') AS category, ABS(t.amount) AS amount " +
  'FROM finance_transactions t ' +
  'LEFT JOIN finance_categories c ON COALESCE(c.convex_id, CAST(c.id AS TEXT)) = t.category_id AND c.user_id = t.user_id ' +
  "WHERE t.user_id = 'user-1' AND t.kind = 'expense' " +
  "AND t.day_key >= '2026-09-01' AND t.day_key < '2026-10-01' " +
  'ORDER BY amount DESC';

const TREND_HISTORY: ConversationTurn[] = [
  { question: 'spending trend this week', answer: '…', sql: SPEND_TREND_SQL, intentKind: 'spendTrend' },
];

const CATEGORY_HISTORY: ConversationTurn[] = [
  { question: 'spending by category this week', answer: '…', sql: SPEND_BY_CATEGORY_SQL, intentKind: 'spendByCategory' },
];

function resolve(text: string, history: ConversationTurn[] = TREND_HISTORY) {
  return resolveFollowUp(text, history, NOW);
}

describe('followUps — shape detection', () => {
  it('needs history', () => {
    expect(looksLikeFollowUp('and by category?', [])).toBe(false);
    expect(looksLikeFollowUp('and by category?', TREND_HISTORY)).toBe(true);
  });

  it.each([
    'and by category?',
    'and what about last month?',
    'what about by day?',
    'why is that?',
    'por qué?',
    'y por mes?',
    'and the top 3?',
  ])('reads %s as a continuation', (text) => {
    expect(looksLikeFollowUp(text, TREND_HISTORY)).toBe(true);
  });

  it('reads a bare regrouping as a continuation', () => {
    // People drop the connective: after a spending trend, "by category" can only
    // mean "regroup that".
    expect(looksLikeFollowUp('by category', TREND_HISTORY)).toBe(true);
    expect(looksLikeFollowUp('por mes', TREND_HISTORY)).toBe(true);
    // …but not when the turn names its own subject.
    expect(looksLikeFollowUp('show my spending by category', TREND_HISTORY)).toBe(false);
  });

  it('does not read a fresh subject as a continuation', () => {
    expect(looksLikeFollowUp('why did my spending go up?', TREND_HISTORY)).toBe(false);
    expect(looksLikeFollowUp('how much did I spend in August', TREND_HISTORY)).toBe(false);
  });

  it('does not read a long turn as a continuation', () => {
    const long = 'and can you also tell me how that compares to the month before last month';
    expect(long.split(' ').length).toBeGreaterThan(FOLLOW_UP_MAX_WORDS);
    expect(looksLikeFollowUp(long, TREND_HISTORY)).toBe(false);
  });
});

describe('followUps — resolved question', () => {
  it('inherits the previous subject and swaps the window', () => {
    const result = resolve('what about last month?');
    expect(result.isFollowUp).toBe(true);
    expect(result.resolvedQuestion).toBe('spending trend last month');
    expect(result.appliedTransforms).toContain('timeframe');
  });

  it('replaces the old window instead of stacking two', () => {
    expect(resolve('and this month?').resolvedQuestion).toBe('spending trend this month');
  });

  it('appends the new dimension to the inherited subject', () => {
    const result = resolve('and by category?');
    expect(result.resolvedQuestion).toBe('spending trend by category');
    // No SQL is reused here, so no SQL transform is reported; the transform
    // survives in the resolved question, which is what gets re-planned.
    expect(result.appliedTransforms).toEqual([]);
    expect(result.reusedSql).toBeUndefined();
  });

  it('does not read a dimension phrase as a time window', () => {
    const result = resolve('and by month?');
    expect(result.appliedTransforms).toContain('byMonth');
    expect(result.appliedTransforms).not.toContain('timeframe');
    expect(result.resolvedQuestion).toBe('spending trend by month');
  });

  it('leaves a standalone question alone', () => {
    const result = resolve('how much did I spend in August');
    expect(result.isFollowUp).toBe(false);
    expect(result.resolvedQuestion).toBe('how much did I spend in August');
    expect(result.reusedSql).toBeUndefined();
    expect(result.appliedTransforms).toEqual([]);
  });

  it('resolves against the question when there is no SQL to reuse', () => {
    const history: ConversationTurn[] = [{ question: 'spending trend this week' }];
    const result = resolve('what about last month?', history);
    expect(result.isFollowUp).toBe(true);
    expect(result.resolvedQuestion).toBe('spending trend last month');
    expect(result.reusedSql).toBeUndefined();
    expect(result.sourceTurnIndex).toBe(-1);
  });

  it('does not leave an orphaned question mark in a composed question', () => {
    // The resolved question is quoted back to the user in the follow-up ack, so a
    // stray "?" from the clause that was stripped out would be read out loud.
    const history: ConversationTurn[] = [
      { question: 'How much did I spend this week?', sql: SPEND_TREND_SQL },
    ];
    expect(resolve('and by category?', history).resolvedQuestion).toBe(
      'How much did I spend by category',
    );
    expect(resolve('what about last month?', history).resolvedQuestion).toBe(
      'How much did I spend last month',
    );
  });

  it('reports what the turn asked for even when the SQL could not be rewritten', () => {
    // The trend query has no categories join, so the regrouping cannot be applied
    // to it — but the turn did ask for one, and the re-plan is driven by it.
    const result = resolve('and by category?');
    expect(result.requestedTransforms).toContain('byCategory');
    expect(result.appliedTransforms).toEqual([]);
    expect(result.reusedSql).toBeUndefined();
  });

  it('reports no transforms for a fresh question', () => {
    const result = resolve('how much did I spend in August');
    expect(result.requestedTransforms).toEqual([]);
  });

  it('is a no-op with no history at all', () => {
    const result = resolve('and by category?', []);
    expect(result.isFollowUp).toBe(false);
    expect(result.resolvedQuestion).toBe('and by category?');
    expect(result.reusedSql).toBeUndefined();
  });
});

describe('followUps — SQL reuse', () => {
  it('swaps the date window in the previous query', () => {
    const result = resolve('what about last month?');
    // "last month" resolves to the previous calendar month, not 30 days back.
    expect(result.reusedSql).toContain("day_key >= '2026-08-01'");
    expect(result.reusedSql).toContain("day_key < '2026-09-01'");
    expect(result.sourceTurnIndex).toBe(0);
  });

  it('regroups a trend by month when the column is already there', () => {
    const result = resolve('and by month?');
    expect(result.reusedSql).toContain('GROUP BY substr(day_key, 1, 7)');
    expect(result.appliedTransforms).toEqual(['byMonth']);
  });

  it('regroups a month bucket back by day', () => {
    const history: ConversationTurn[] = [
      {
        question: 'spending by month this year',
        sql: SPEND_TREND_SQL.replace('GROUP BY day_key', 'GROUP BY substr(day_key, 1, 7)'),
      },
    ];
    const result = resolve('and by day?', history);
    expect(result.reusedSql).toContain('GROUP BY day_key');
  });

  it('treats an already-correct grouping as a no-op rather than a refusal', () => {
    const result = resolve('and by day?', TREND_HISTORY);
    expect(result.reusedSql).toBe(SPEND_TREND_SQL);
    expect(result.appliedTransforms).toEqual(['byDay']);
  });

  it('tightens the LIMIT of a ranked query for "and the top 3?"', () => {
    const history: ConversationTurn[] = [{ question: 'my biggest expenses this month', sql: RANKED_SQL }];
    const result = resolve('and the top 3?', history);
    expect(result.appliedTransforms).toContain('topN');
    expect(result.reusedSql).toMatch(/LIMIT 3$/);
  });

  it('refuses a top-N on an unranked query, which would answer "the first n"', () => {
    const result = resolve('and the top 3?');
    expect(result.appliedTransforms).toEqual([]);
    expect(result.reusedSql).toBeUndefined();
    expect(result.resolvedQuestion).toBe('spending trend top 3');
  });

  it('reuses a query unchanged for a bare "why is that?"', () => {
    const result = resolve('why is that?');
    expect(result.appliedTransforms).toEqual(['reuseQuery']);
    expect(result.reusedSql).toBe(SPEND_TREND_SQL);
  });

  it('refuses to add a category breakdown the previous query cannot express', () => {
    // The trend query has no `finance_categories` join, so a partial rewrite
    // would answer a different question than the one asked.
    const result = resolve('and by category?');
    expect(result.reusedSql).toBeUndefined();
    expect(result.appliedTransforms).toEqual([]);
    expect(result.resolvedQuestion).toBe('spending trend by category');
  });

  it('regroups a category breakdown by day when the join is already there', () => {
    const result = resolve('and by day?', CATEGORY_HISTORY);
    expect(result.reusedSql).toContain('GROUP BY day_key');
    expect(result.appliedTransforms).toEqual(['byDay']);
  });

  it('treats an already-category breakdown as a no-op', () => {
    const result = resolve('and by category?', CATEGORY_HISTORY);
    expect(result.reusedSql).toBe(SPEND_BY_CATEGORY_SQL);
    expect(result.appliedTransforms).toEqual(['byCategory']);
  });

  it('every reused query still passes the guard', () => {
    const cases = ['what about last month?', 'and by month?', 'and by day?', 'why is that?'];
    for (const text of cases) {
      const result = resolve(text);
      expect(result.reusedSql, `${text} should reuse the query`).toBeDefined();
      const guard = guardReadQuery(result.reusedSql!);
      if (!guard.ok) throw new Error(`guard refused reused SQL for "${text}": ${guard.code} — ${guard.message}`);
      expect(guard.sql).toContain('user-1');
    }
  });

  it('clamps a top-N it does parse', () => {
    const history: ConversationTurn[] = [{ question: 'my biggest expenses this month', sql: RANKED_SQL }];
    // 999 is out of the phrase parser's range, so nothing is rewritten.
    const result = resolve('and the top 999?', history);
    expect(result.appliedTransforms).not.toContain('topN');
  });

  it('only reuses the newest turn\'s SQL, never an older one', () => {
    const history: ConversationTurn[] = [
      { question: 'spending trend last month', sql: SPEND_TREND_SQL },
      { question: 'spending trend this week' },
    ];
    // The newest turn has no SQL, so nothing is reused even though an older one does.
    const result = resolve('and by month?', history);
    expect(result.sourceTurnIndex).toBe(-1);
    expect(result.reusedSql).toBeUndefined();
    expect(result.resolvedQuestion).toBe('spending trend by month');
  });

  it('reuses the newest turn when it does have SQL', () => {
    const history: ConversationTurn[] = [
      { question: 'spending trend last month', sql: SPEND_TREND_SQL.replace('2026-09-28', '2026-08-31') },
      { question: 'spending trend this week', sql: SPEND_TREND_SQL },
    ];
    const result = resolve('and by month?', history);
    expect(result.sourceTurnIndex).toBe(1);
    expect(result.reusedSql).toContain("day_key >= '2026-09-28'");
  });
});

describe('followUps — every dimension', () => {
  it.each([
    ['and by day?', 'GROUP BY day_key'],
    ['and by month?', 'GROUP BY substr(day_key, 1, 7)'],
    ['por día?', 'GROUP BY day_key'],
    ['por mes?', 'GROUP BY substr(day_key, 1, 7)'],
  ])('resolves %s to a regrouping', (text, expected) => {
    const result = resolve(text);
    expect(result.reusedSql).toContain(expected);
    expect(guardReadQuery(result.reusedSql!).ok).toBe(true);
  });

  it('refuses a store breakdown when the store table was never queried', () => {
    expect(resolve('and by store?').reusedSql).toBeUndefined();
  });

  it('regroups by store when the store table is already there', () => {
    const history: ConversationTurn[] = [
      {
        question: 'spending by store this month',
        sql: SPEND_BY_CATEGORY_SQL
          .replace('finance_categories', 'finance_stores')
          .replace('GROUP BY category', 'GROUP BY store'),
      },
    ];
    const result = resolve('and by day?', history);
    expect(result.reusedSql).toContain('GROUP BY day_key');
  });
});
