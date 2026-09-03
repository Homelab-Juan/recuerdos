import { describe, expect, it } from 'vitest';
import { drawdownOfferFor, provisioningFlagFor, seedDistributionValues } from './partialDrawdown';
import { obligationCycle } from '@/lib/finance/annualProvisioning';
import type { Recurring } from '@/lib/types/finance';

// Scope 3 call-site clamp. The fixtures below reuse the ones A1's pure-model
// tests already pin (lib/finance/annualProvisioning.test.ts — 'reports
// catch-up, shortfall, and dormant states...', incl. the
// `partialDrawdown { covered: 0, fromAccount: 2000 }` pin): same obligations,
// same `today`, no new golden numbers.

const item = (amount: number, monthOfYear: number, name = 'item'): Recurring => ({
  userId: 'user' as Recurring['userId'], accountId: 'account' as Recurring['accountId'], categoryId: 'category' as Recurring['categoryId'],
  name, amount, kind: 'expense', frequency: 'yearly', dayOfMonth: 1, monthOfYear,
  hour: 0, isActive: true, createdAt: 0, updatedAt: 0,
});

describe('drawdownOfferFor (Scope 3 call-site clamp)', () => {
  it('draws only the covered amount for a catch_up obligation (A1 catch_up fixture, reserved 20)', () => {
    const obligation = { recurring: item(100, 1, 'Due'), children: [item(100, 1, 'Due')] };
    const catchUpToday = new Date('2026-12-31T00:00:00Z');
    const cycle = obligationCycle(obligation, { obligation, reserved: 20, today: catchUpToday }, catchUpToday);
    expect(cycle.state).toBe('catch_up');
    expect(cycle.partialDrawdown).toEqual({ covered: 20, fromAccount: 80 });
    // The covered amount — not the full posted payment — reaches the draw call,
    // and the remainder (fromAccount) is reported display-only.
    expect(drawdownOfferFor(cycle, 100)).toEqual({ amount: 20, noCoverage: false, remainder: 80 });
  });

  it('disables the offer and reports the account remainder for a shortfall at covered = 0 (A1 shortfall pin)', () => {
    const obligation = { recurring: item(1000, 7, 'Future'), children: [item(2000, 7, 'Future')] };
    const today = new Date('2026-01-01T00:00:00Z');
    const cycle = obligationCycle(obligation, { obligation, reserved: 0, today }, today);
    expect(cycle.state).toBe('shortfall');
    expect(cycle.partialDrawdown).toEqual({ covered: 0, fromAccount: 2000 });
    // covered = 0: nothing to draw; the offer must not be actionable.
    expect(drawdownOfferFor(cycle, 2000)).toEqual({ amount: 0, noCoverage: true, remainder: 2000 });
  });

  it('keeps the full posted payment for a fully covered obligation', () => {
    const obligation = { recurring: item(100, 7, 'Due'), children: [item(100, 7, 'Due')] };
    const today = new Date('2026-01-01T00:00:00Z');
    const cycle = obligationCycle(obligation, { obligation, reserved: 200, today }, today);
    expect(cycle.state).toBe('covered');
    expect(drawdownOfferFor(cycle, 100)).toEqual({ amount: 100, noCoverage: false, remainder: 0 });
  });

  it('never draws more than the posted payment (underpaid edge)', () => {
    const obligation = { recurring: item(100, 1, 'Due'), children: [item(100, 1, 'Due')] };
    const catchUpToday = new Date('2026-12-31T00:00:00Z');
    const cycle = obligationCycle(obligation, { obligation, reserved: 20, today: catchUpToday }, catchUpToday);
    expect(cycle.state).toBe('catch_up');
    expect(drawdownOfferFor(cycle, 10)).toEqual({ amount: 10, noCoverage: false, remainder: 80 });
  });
});

// Scope 4 chip derivation. Reuses the A1 pure-model fixtures (same obligations,
// same `today`, same `reserved`) that already pin the catch_up/shortfall states;
// the chip reads the cycle's `shortfall` gap directly — no new golden numbers.
describe('provisioningFlagFor (Scope 4 state chip)', () => {
  it('flags a catch_up cycle with its gap and a primary tone (A1 catch_up fixture)', () => {
    const obligation = { recurring: item(100, 1, 'Due'), children: [item(100, 1, 'Due')] };
    const catchUpToday = new Date('2026-12-31T00:00:00Z');
    const cycle = obligationCycle(obligation, { obligation, reserved: 20, today: catchUpToday }, catchUpToday);
    expect(cycle.state).toBe('catch_up');
    const flag = provisioningFlagFor(cycle);
    expect(flag).not.toBeNull();
    expect(flag?.state).toBe('catch_up');
    expect(flag?.tone).toBe('primary');
    expect(flag?.gap).toBe(cycle.shortfall);
    expect(flag?.gap).toBeGreaterThan(0);
  });

  it('flags a shortfall cycle with its gap and a danger tone (A1 shortfall fixture)', () => {
    const obligation = { recurring: item(1000, 7, 'Future'), children: [item(2000, 7, 'Future')] };
    const today = new Date('2026-01-01T00:00:00Z');
    const cycle = obligationCycle(obligation, { obligation, reserved: 0, today }, today);
    expect(cycle.state).toBe('shortfall');
    const flag = provisioningFlagFor(cycle);
    expect(flag?.state).toBe('shortfall');
    expect(flag?.tone).toBe('danger');
    expect(flag?.gap).toBe(cycle.shortfall);
    expect(flag?.gap).toBeGreaterThan(0);
  });

  it('returns null for a fully covered cycle (no chip)', () => {
    const obligation = { recurring: item(100, 7, 'Due'), children: [item(100, 7, 'Due')] };
    const today = new Date('2026-01-01T00:00:00Z');
    const cycle = obligationCycle(obligation, { obligation, reserved: 200, today }, today);
    expect(cycle.state).toBe('covered');
    expect(provisioningFlagFor(cycle)).toBeNull();
  });

  it('returns null for a dormant cycle (no chip)', () => {
    const obligation = { recurring: item(100, 1, 'Inactive'), children: [] };
    const today = new Date('2026-01-01T00:00:00Z');
    const cycle = obligationCycle(obligation, { obligation, today }, today);
    expect(cycle.state).toBe('dormant');
    expect(provisioningFlagFor(cycle)).toBeNull();
  });
});

// Scope 4 top-up prefill: the sheet seeds its per-account distribution with the
// current allocations plus a deterministic greedy fill of the exact shortfall,
// capped at each account's available balance (mirrors the topUp op's greedy).
describe('seedDistributionValues (Scope 4 top-up prefill)', () => {
  it('prefills the exact shortfall on top of the current allocations (deterministic, ascending id)', () => {
    const savingsAccounts = [{ accountId: 'a1', balance: 100 }, { accountId: 'a2', balance: 50 }];
    const currentAllocations = [{ accountId: 'a1', amount: 30 }, { accountId: 'a2', amount: 10 }];
    const seeded = seedDistributionValues(savingsAccounts, currentAllocations, 80);
    expect(seeded['a1']).toBe('110');
    expect(seeded['a2']).toBe('10');
    expect(Number(seeded['a1']) + Number(seeded['a2'])).toBe(120);
  });

  it('caps the prefill at available capacity when the shortfall exceeds it', () => {
    const savingsAccounts = [{ accountId: 'a1', balance: 30 }, { accountId: 'a2', balance: 40 }];
    const seeded = seedDistributionValues(savingsAccounts, [], 100);
    expect(seeded['a1']).toBe('30');
    expect(seeded['a2']).toBe('40');
    expect(Number(seeded['a1']) + Number(seeded['a2'])).toBe(70);
  });

  it('keeps the current-allocations distribution when no prefill is set', () => {
    const savingsAccounts = [{ accountId: 'a1', balance: 100 }, { accountId: 'a2', balance: 50 }];
    const currentAllocations = [{ accountId: 'a1', amount: 30 }, { accountId: 'a2', amount: 10 }];
    const seeded = seedDistributionValues(savingsAccounts, currentAllocations);
    expect(seeded['a1']).toBe('30');
    expect(seeded['a2']).toBe('10');
  });
});
