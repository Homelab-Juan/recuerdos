/// <reference types="vite/client" />

import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';

describe('formatFinanceMonthLabel (picker format)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function loadFormatter() {
    // The module reads the current locale + calls `new Date()` for the
    // "current year" comparison. Both are mocked per-test below.
    const mod = await import('../utils');
    return mod.formatFinanceMonthLabel;
  }

  it('returns just the capitalised month name for the current year', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    const formatFinanceMonthLabel = await loadFormatter();
    expect(formatFinanceMonthLabel('2026-06', 'picker')).toBe('Junio');
  });

  it('appends /YY for past years', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    const formatFinanceMonthLabel = await loadFormatter();
    expect(formatFinanceMonthLabel('2025-03', 'picker')).toBe('Marzo/25');
  });

  it('appends /YY for future years', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    const formatFinanceMonthLabel = await loadFormatter();
    expect(formatFinanceMonthLabel('2027-01', 'picker')).toBe('Enero/27');
  });

  it('falls back to the raw key when the month key is malformed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    const formatFinanceMonthLabel = await loadFormatter();
    expect(formatFinanceMonthLabel('not-a-key', 'picker')).toBe('not-a-key');
  });
});
