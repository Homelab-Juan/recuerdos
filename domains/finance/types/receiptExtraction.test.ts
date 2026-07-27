/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';
import { ReceiptExtraction } from './receiptExtraction';

describe('ReceiptExtraction', () => {
  it('parses a minimal payload with only amount', () => {
    const result = ReceiptExtraction.parse({ amount: 12.34 });
    expect(result.amount).toBe(12.34);
    expect(result.merchantName).toBeUndefined();
  });

  it('coerces amount from string', () => {
    const result = ReceiptExtraction.parse({ amount: '3.45' });
    expect(result.amount).toBe(3.45);
  });

  it('strips unknown keys like storeId', () => {
    const result = ReceiptExtraction.parse({
      amount: 45.67,
      merchantName: 'Walmart',
      storeId: 'some-id',
    });
    expect(result.amount).toBe(45.67);
    expect(result.merchantName).toBe('Walmart');
    expect('storeId' in result).toBe(false);
  });

  it('parses a full payload', () => {
    const result = ReceiptExtraction.parse({
      merchantName: 'Soriana',
      amount: 250.5,
      currency: 'MXN',
      date: '2026-07-27',
      time: '14:30',
      transactionType: 'expense',
    });
    expect(result.merchantName).toBe('Soriana');
    expect(result.amount).toBe(250.5);
    expect(result.currency).toBe('MXN');
    expect(result.date).toBe('2026-07-27');
    expect(result.time).toBe('14:30');
    expect(result.transactionType).toBe('expense');
  });

  it('normalizes DD/MM/YYYY date', () => {
    const result = ReceiptExtraction.parse({ amount: 10, date: '13/07/2016' });
    expect(result.date).toBe('2016-07-13');
  });

  it('maps purchase to expense', () => {
    const result = ReceiptExtraction.parse({ amount: 10, transactionType: 'purchase' });
    expect(result.transactionType).toBe('expense');
  });

  it('maps sale to income', () => {
    const result = ReceiptExtraction.parse({ amount: 10, transactionType: 'sale' });
    expect(result.transactionType).toBe('income');
  });

  it('rejects negative amount', () => {
    expect(() => ReceiptExtraction.parse({ amount: -10 })).toThrow();
  });

  it('rejects invalid currency format', () => {
    expect(() =>
      ReceiptExtraction.parse({ amount: 10, currency: 'USDX' }),
    ).toThrow();
    expect(() =>
      ReceiptExtraction.parse({ amount: 10, currency: 'usd' }),
    ).toThrow();
  });

  it('rejects invalid date format', () => {
    expect(() =>
      ReceiptExtraction.parse({ amount: 10, date: '2026/07/27' }),
    ).toThrow();
  });

  it('rejects invalid time format', () => {
    expect(() =>
      ReceiptExtraction.parse({ amount: 10, time: '25:00' }),
    ).toThrow();
  });

  it('defaults unrecognized transactionType to expense', () => {
    const result = ReceiptExtraction.parse({
      amount: 10,
      transactionType: 'transfer',
    });
    expect(result.transactionType).toBe('expense');
  });
});
