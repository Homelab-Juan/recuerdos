/**
 * Extraction → proposal, and the proposal's own validation.
 *
 * These are the two places a wrong amount could enter the app, so the tests are
 * written as the properties that must hold rather than as snapshots of the
 * current mapping: a complete receipt maps exactly, a missing field is *recorded*
 * as missing instead of guessed at, an unmatched category is never carried into
 * the write, and a correction the editor made is re-validated before it counts.
 */
import { describe, expect, it } from 'vitest';

import { toDayKey } from '@/shared/utils/dateUtils';
import type { ReceiptExtraction } from '@/domains/finance/types/receiptExtraction';
import type { CategoryCandidate, StoreCandidate } from '@/domains/finance/utils/receiptResolver';

import {
  buildReceiptProposal,
  occurredAtFor,
  parseReceiptProposal,
  withReceiptEdits,
} from './receiptProposal';
import { receiptProposalSpec } from './receiptProposalSpec';

const NOW = new Date(2026, 4, 18, 9, 30);

const CATEGORIES: CategoryCandidate[] = [
  { id: 'cat-groceries' as CategoryCandidate['id'], name: 'Supermercado' },
  { id: 'cat-fuel' as CategoryCandidate['id'], name: 'Gasolina' },
];
const STORES: StoreCandidate[] = [
  { id: 'store-mercadona' as StoreCandidate['id'], name: 'Mercadona' },
];

const COMPLETE: ReceiptExtraction = {
  amount: 24.75,
  currency: 'EUR',
  date: '2026-03-07',
  time: '21:45',
  transactionType: 'expense',
  merchantName: 'Mercadona',
  suggestedCategory: 'Supermercado',
};

function build(extraction: Partial<ReceiptExtraction> = {}, context = {}) {
  return buildReceiptProposal(
    { amount: 10, ...extraction } as ReceiptExtraction,
    { imageUri: 'file:///receipt.jpg', now: NOW, stores: STORES, categories: CATEGORIES, ...context },
  );
}

describe('buildReceiptProposal — a complete receipt', () => {
  it('maps every field the model read, and assumes nothing', () => {
    const result = build(COMPLETE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.proposal).toMatchObject({
      amount: 24.75,
      currency: 'EUR',
      dayKey: '2026-03-07',
      transactionTime: '21:45',
      kind: 'expense',
      merchantName: 'Mercadona',
      categoryId: 'cat-groceries',
      categoryName: 'Supermercado',
      storeId: 'store-mercadona',
      storeName: 'Mercadona',
      receiptPath: 'file:///receipt.jpg',
    });
    expect(result.proposal.assumptions).toEqual([]);
  });

  it('keeps the image it read as the receipt path, so the write can point at it', () => {
    const result = build(COMPLETE);
    expect(result.ok && result.proposal.receiptPath).toBe('file:///receipt.jpg');
  });
});

describe('buildReceiptProposal — what it refuses to invent', () => {
  it('falls back to today and says so when the receipt states no date', () => {
    const result = build({ date: undefined });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.proposal.dayKey).toBe(toDayKey(NOW));
    expect(result.proposal.assumptions).toContain('date_missing');
  });

  it('records a missing time rather than inventing midnight', () => {
    const result = build({ time: undefined });
    expect(result.ok && result.proposal.transactionTime).toBeUndefined();
    expect(result.ok && result.proposal.assumptions).toContain('time_missing');
  });

  it('records a missing merchant rather than naming the transaction after the category', () => {
    const result = build({ merchantName: undefined });
    expect(result.ok && result.proposal.merchantName).toBeUndefined();
    expect(result.ok && result.proposal.assumptions).toContain('merchant_missing');
  });

  it("takes the currency from the account, and flags it when neither states one", () => {
    const fromAccount = build({ currency: undefined }, { currency: 'GBP' });
    expect(fromAccount.ok && fromAccount.proposal.currency).toBe('GBP');
    expect(fromAccount.ok && fromAccount.proposal.assumptions).not.toContain('currency_missing');

    const fromNowhere = build({ currency: undefined });
    expect(fromNowhere.ok && fromNowhere.proposal.currency).toBe('EUR');
    expect(fromNowhere.ok && fromNowhere.proposal.assumptions).toContain('currency_missing');
  });

  it('refuses a date the calendar does not have, instead of writing it', () => {
    const result = build({ date: '2026-02-31' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.join(' ')).toContain('dayKey');
  });
});

describe('buildReceiptProposal — auto-categorisation is advisory', () => {
  it('carries a category only once the finance resolver matched one', () => {
    const result = build({ suggestedCategory: 'Supermercado' });
    expect(result.ok && result.proposal.categoryId).toBe('cat-groceries');
    expect(result.ok && result.proposal.categoryName).toBe('Supermercado');
    // A resolved category is not a guess, so it is not reported as one.
    expect(result.ok && result.proposal.categoryGuess).toBeUndefined();
    expect(result.ok && result.proposal.assumptions).not.toContain('category_unmatched');
  });

  it('keeps an unmatched guess as a guess and writes no category id', () => {
    const result = build({ suggestedCategory: 'Repuestos del coche', merchantName: undefined });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The dangerous field: a nearest-match category would silently mis-file the
    // row, so nothing is chosen.
    expect(result.proposal.categoryId).toBeUndefined();
    expect(result.proposal.categoryName).toBeUndefined();
    expect(result.proposal.categoryGuess).toBe('Repuestos del coche');
    expect(result.proposal.assumptions).toContain('category_unmatched');
  });

  it('writes no store id when no store matched, and says so', () => {
    const result = build({ merchantName: 'Panadería de la esquina' });
    expect(result.ok && result.proposal.storeId).toBeUndefined();
    expect(result.ok && result.proposal.storeName).toBeUndefined();
    expect(result.ok && result.proposal.assumptions).toContain('store_unmatched');
  });

  it('falls back to the merchant when the model named no category', () => {
    // 'gasolina servi' vs the 'Gasolina' category clears the resolver threshold
    // on the substring bonus, so this exercises the fallback rather than the
    // `suggestedCategory` path.
    const result = build({ suggestedCategory: undefined, merchantName: 'Gasolina Servi' });
    expect(result.ok && result.proposal.categoryId).toBe('cat-fuel');
  });
});

describe('occurredAtFor', () => {
  it('is local midnight on the day key, and round-trips back to it', () => {
    const occurredAt = occurredAtFor('2026-03-07');
    expect(occurredAt).toBe(new Date(2026, 2, 7).getTime());
    expect(toDayKey(new Date(occurredAt))).toBe('2026-03-07');
  });

  it('applies a wall-clock time without moving the day', () => {
    const occurredAt = occurredAtFor('2026-03-07', '21:45');
    const date = new Date(occurredAt);
    expect(date.getHours()).toBe(21);
    expect(date.getMinutes()).toBe(45);
    expect(toDayKey(date)).toBe('2026-03-07');
  });

  it('is what the proposal carries, so dayKey and occurredAt cannot disagree', () => {
    const result = build(COMPLETE);
    expect(result.ok && result.proposal.occurredAt).toBe(
      new Date(2026, 2, 7, 21, 45).getTime(),
    );
  });
});

describe('parseReceiptProposal — the last gate before a write', () => {
  const valid = build(COMPLETE);
  if (!valid.ok) throw new Error('fixture failed to build');

  it('accepts a well-formed proposal unchanged', () => {
    const parsed = parseReceiptProposal(valid.proposal);
    expect(parsed.ok).toBe(true);
    expect(parsed.ok && parsed.proposal.amount).toBe(24.75);
  });

  it.each([
    ['zero', { amount: 0 }],
    ['negative', { amount: -1 }],
    ['not a number', { amount: Number.NaN }],
    ['infinite', { amount: Number.POSITIVE_INFINITY }],
    ['a bad currency', { currency: 'euros' }],
    ['a bad day key', { dayKey: '07/03/2026' }],
    ['a bad time', { transactionTime: '25:00' }],
    ['a transfer', { kind: 'transfer' }],
    ['no image', { receiptPath: '' }],
    ['an unknown assumption', { assumptions: ['vibes'] }],
  ])('refuses %s', (_label, patch) => {
    const parsed = parseReceiptProposal({ ...valid.proposal, ...patch });
    expect(parsed.ok, `${_label} was accepted`).toBe(false);
  });
});

describe('withReceiptEdits — a correction is re-validated, not trusted', () => {
  const base = build(COMPLETE);
  if (!base.ok) throw new Error('fixture failed to build');

  it('applies a corrected amount in either decimal convention', () => {
    const withComma = withReceiptEdits(base.proposal, { amountText: '31,40', nameText: '' });
    expect(withComma.ok && withComma.proposal.amount).toBe(31.4);

    const withDot = withReceiptEdits(base.proposal, { amountText: '31.40', nameText: '' });
    expect(withDot.ok && withDot.proposal.amount).toBe(31.4);
  });

  it('applies a corrected name and trims it', () => {
    const edited = withReceiptEdits(base.proposal, { amountText: '', nameText: '  Mercadona Centro  ' });
    expect(edited.ok && edited.proposal.merchantName).toBe('Mercadona Centro');
  });

  it('keeps the original while a field is still blank, so typing is not fought', () => {
    const blank = withReceiptEdits(base.proposal, { amountText: '', nameText: '' });
    expect(blank.ok && blank.proposal.amount).toBe(24.75);
    expect(blank.ok && blank.proposal.merchantName).toBe('Mercadona');
  });

  it.each([['abc'], ['0'], ['-4'], ['.']])('refuses the amount %j', (amountText) => {
    expect(withReceiptEdits(base.proposal, { amountText, nameText: '' }).ok).toBe(false);
  });

  it('refuses a name that is only whitespace', () => {
    expect(withReceiptEdits(base.proposal, { amountText: '', nameText: '   ' }).ok).toBe(false);
  });

  it('leaves every other field of the proposal alone', () => {
    const edited = withReceiptEdits(base.proposal, { amountText: '9,99', nameText: 'Pan' });
    if (!edited.ok) throw new Error('expected the edit to apply');
    expect(edited.proposal).toMatchObject({
      amount: 9.99,
      merchantName: 'Pan',
      dayKey: '2026-03-07',
      kind: 'expense',
      categoryId: 'cat-groceries',
      receiptPath: 'file:///receipt.jpg',
    });
  });
});

describe('receiptProposalSpec — the preview is a real ViewSpec', () => {
  it('renders the amount and the fields through the shared block registry', () => {
    const built = build(COMPLETE);
    if (!built.ok) throw new Error('fixture failed to build');
    const spec = receiptProposalSpec(built.proposal);

    const kpi = spec.blocks.find((block) => block.type === 'kpi');
    expect(kpi?.type === 'kpi' && kpi.value).toBe(24.75);
    expect(kpi?.type === 'kpi' && kpi.display).toContain('24');

    // Every field the reader needs to check, as its own labelled row. The
    // labels are localized, so the shape is what is asserted here; the
    // assumption list below pins which value lands in which row.
    const list = spec.blocks.find((block) => block.type === 'list');
    expect(list?.type).toBe('list');
    if (list?.type !== 'list') return;
    expect(list.items).toHaveLength(7);
    for (const item of list.items) {
      expect(item.title.length, 'a field row has no label').toBeGreaterThan(0);
      expect(item.value, 'a field row has no value').toBeTruthy();
    }
  });

  it('lists the assumptions instead of hiding them', () => {
    const built = build({ date: undefined, time: undefined, merchantName: undefined });
    if (!built.ok) throw new Error('fixture failed to build');
    const spec = receiptProposalSpec(built.proposal);

    const insight = spec.blocks.find((block) => block.type === 'insight');
    expect(insight?.type === 'insight' && insight.insight.tone).toBe('warning');

    const assumptionList = spec.blocks.filter((block) => block.type === 'list').at(-1);
    expect(assumptionList?.type === 'list' && assumptionList.items).toHaveLength(
      built.proposal.assumptions.length,
    );
  });

  it('omits the assumption blocks entirely when the receipt stated everything', () => {
    const built = build(COMPLETE);
    if (!built.ok) throw new Error('fixture failed to build');
    const spec = receiptProposalSpec(built.proposal);
    expect(spec.blocks.some((block) => block.type === 'insight')).toBe(false);
  });

  it('marks an unmatched category as danger, so it is not read as resolved', () => {
    const built = build({ suggestedCategory: 'Repuestos' });
    if (!built.ok) throw new Error('fixture failed to build');
    const spec = receiptProposalSpec(built.proposal);
    const list = spec.blocks.find((block) => block.type === 'list');
    expect(list?.type).toBe('list');
    if (list?.type !== 'list') return;
    // Row order is part of the contract the editor's fields are addressed by:
    // kind, date, time, merchant, category, store, currency.
    const category = list.items[4];
    expect(category.tone).toBe('danger');
    expect(category.value).toBe('Repuestos');
  });
});
