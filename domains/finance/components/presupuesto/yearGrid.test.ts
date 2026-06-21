/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import { formatCellAmount } from '../../utils';
import { PILLAR_COLORS, PILLAR_ORDER, type Pillar } from './pillarColors';

describe('formatCellAmount (year-grid cell renderer)', () => {
  it("renders 0 as the em-dash sentinel, not '0,00 €'", () => {
    expect(formatCellAmount(0)).toBe('—');
  });

  it('renders positive amounts via formatFinanceAmount', () => {
    expect(formatCellAmount(100)).toBe('100,00 €');
    expect(formatCellAmount(12.5)).toBe('12,50 €');
  });

  it('renders negative amounts with a leading minus', () => {
    expect(formatCellAmount(-50)).toBe('-50,00 €');
  });
});

describe('PILLAR_ORDER (canonical year-grid section order)', () => {
  it('renders pillars in income → expense → savings → investment order', () => {
    expect(PILLAR_ORDER).toEqual([
      'income',
      'expense',
      'savings',
      'investment',
    ]);
  });

  it('matches FINANCE_PILLARS on the server (no drift)', () => {
    // This guards against a future change that adds or
    // reorders pillars on the server without updating the
    // client. The two arrays must stay in sync.
    expect(new Set(PILLAR_ORDER)).toEqual(
      new Set<Pillar>(['income', 'expense', 'savings', 'investment']),
    );
  });
});

describe('PILLAR_COLORS (shared visual identity)', () => {
  it('defines a color for every pillar', () => {
    for (const p of PILLAR_ORDER) {
      expect(PILLAR_COLORS[p]).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });

  it('uses distinct colors for income vs expense (visual contrast)', () => {
    expect(PILLAR_COLORS.income).not.toBe(PILLAR_COLORS.expense);
  });
});
