import { describe, expect, it } from 'vitest';
import { drawdownOfferFor } from './partialDrawdown';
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
