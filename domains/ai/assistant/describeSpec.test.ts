import { describe, expect, it } from 'vitest';

import { t } from '@/i18n';

import { describeSpecAsText } from './describeSpec';
import type { ViewSpec } from '@/lib/ai/v2/viewSpec';

const spec: ViewSpec = {
  id: 'spend-2026-03',
  title: 'Spending this week',
  summary: '320,00 € across 14 transactions.',
  blocks: [
    { id: 'kpi', type: 'kpi', label: 'Total', value: 320, display: '320,00 €' },
    {
      id: 'bars',
      type: 'bar',
      title: 'By day',
      format: 'currency',
      series: [
        { label: 'total', unit: 'EUR', values: [10, 20], categories: ['Mon', 'Tue'] },
      ],
    },
    {
      id: 'table',
      type: 'table',
      title: 'Categories',
      columns: [
        { key: 'category', header: 'Category' },
        { key: 'total', header: 'Total', numeric: true },
      ],
      rows: [{ category: 'Groceries', total: 120.5 }],
    },
    { id: 'note', type: 'insight', insight: { tone: 'neutral', text: 'Up 4% on last week.' } },
  ],
};

describe('describeSpecAsText', () => {
  it('leads with the title and the summary, then each block in render order', () => {
    const text = describeSpecAsText(spec);
    expect(text.split('\n').slice(0, 2)).toEqual([
      'Spending this week',
      '320,00 € across 14 transactions.',
    ]);
    expect(text).toContain('Total: 320,00 €');
    expect(text.indexOf('By day')).toBeLessThan(text.indexOf('Categories'));
  });

  it('renders a chart as a tab-separated table so it pastes into a sheet', () => {
    const text = describeSpecAsText(spec);
    expect(text).toContain('total\tEUR');
    expect(text).toContain('Mon\t10');
    expect(text).toContain('Tue\t20');
  });

  it('renders raw figures, not formatted ones, so a paste stays numeric', () => {
    const text = describeSpecAsText(spec);
    expect(text).toContain('Groceries\t120.5');
  });

  it('includes the insight prose and leaves the query out', () => {
    const text = describeSpecAsText({ ...spec, sql: 'SELECT secret FROM finance_transactions' });
    expect(text).toContain('Up 4% on last week.');
    expect(text).not.toContain('SELECT');
  });

  it('says so when the planner could only answer partly', () => {
    const text = describeSpecAsText({ ...spec, partial: true });
    expect(text).toContain(t('ai.copy_partial'));
  });

  it('handles a spec with a single text block without extra blank lines', () => {
    const text = describeSpecAsText({
      id: 't',
      title: 'Note',
      blocks: [{ id: 'b', type: 'text', text: 'One line.' }],
    });
    expect(text).toBe('Note\n\nOne line.');
  });
});
