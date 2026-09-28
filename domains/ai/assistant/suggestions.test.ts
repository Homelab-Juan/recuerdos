import { describe, expect, it } from 'vitest';
import { t } from '@/i18n';

import { suggestionsForTurn } from './suggestions';

const NOW = new Date('2026-03-10T20:15:00.000Z');

const CATEGORY_SQL =
  "SELECT COALESCE(c.name, 'Uncategorised') AS category, COALESCE(SUM(ABS(t.amount)), 0) AS total FROM finance_transactions t LEFT JOIN finance_categories c ON c.id = t.category_id WHERE t.user_id = 'u1' AND t.day_key >= '2026-03-02' AND t.day_key < '2026-03-09' GROUP BY category ORDER BY total DESC";

const TREND_SQL =
  "SELECT day_key, SUM(ABS(amount)) AS total FROM finance_transactions WHERE user_id = 'u1' AND day_key >= '2026-03-02' AND day_key < '2026-03-09' GROUP BY day_key ORDER BY day_key";

describe('suggestionsForTurn', () => {
  it('offers the regroupings the query can actually absorb, first', () => {
    const chips = suggestionsForTurn({
      question: 'How much did I spend by category',
      sql: CATEGORY_SQL,
      hasView: true,
      hasReply: false,
      history: [],
      now: NOW,
    });

    // The categories join is present, so "by store" is not (no stores join) but
    // "by day" and "by month" are (day_key), and "by category" already is.
    expect(chips[0]).toEqual({ id: 'byDay', kind: 'byDay', label: t('ai.followup_regroup_day'), origin: 'data' });
    const ids = chips.map((chip) => chip.id);
    expect(ids).not.toContain('byCategory');
    expect(ids).not.toContain('byStore');
  });

  it('offers a regrouping the previous query could not do', () => {
    const chips = suggestionsForTurn({
      question: 'How much did I spend this week',
      sql: TREND_SQL,
      hasView: true,
      hasReply: false,
      history: [],
      now: NOW,
    });
    const ids = chips.map((chip) => chip.id);
    // No categories join in the trend query, so a category regroup is not offered.
    expect(ids).not.toContain('byCategory');
    // Already grouped by day, so it is not offered twice.
    expect(ids).not.toContain('byDay');
  });

  it('offers coaching examples after a reply and none after a bare view', () => {
    const coached = suggestionsForTurn({
      question: 'I feel tired',
      hasView: false,
      hasReply: true,
      history: [],
      now: NOW,
    });
    expect(coached.some((chip) => chip.origin === 'coach')).toBe(true);

    const viewed = suggestionsForTurn({
      question: 'How much did I spend this week',
      hasView: true,
      hasReply: false,
      history: [],
      now: NOW,
    });
    expect(viewed.some((chip) => chip.origin === 'coach')).toBe(false);
  });

  it('never offers a question already asked in this conversation', () => {
    const chips = suggestionsForTurn({
      question: 'How much did I spend this week?',
      hasView: false,
      hasReply: true,
      history: ['How much did I spend this week', 'I feel tired'],
      now: NOW,
    });
    const labels = chips.map((chip) => chip.label.toLowerCase());
    expect(labels).not.toContain('how much did i spend this week?');
    expect(labels).not.toContain('i feel tired');
  });

  it('stays short enough to be a suggestion row', () => {
    const chips = suggestionsForTurn({
      question: 'q',
      hasView: true,
      hasReply: true,
      history: [],
      now: NOW,
    });
    expect(chips.length).toBeLessThanOrEqual(4);
  });
});
