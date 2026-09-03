import { describe, expect, it } from 'vitest';
import {
  availableForFund,
  effectivePool,
  replayReserved,
  withdrawnByReserve,
  type ReserveLedgerFund,
  type ReserveLedgerLine,
  type ReserveLedgerObligation,
} from './reserveLedger';

const today = new Date('2026-06-01T00:00:00Z');

function provisioningFund(overrides: Partial<ReserveLedgerFund> = {}): ReserveLedgerFund {
  return { id: 'fund', kind: 'provisioning', totalAllocated: 0, ...overrides };
}

function emergencyFund(overrides: Partial<ReserveLedgerFund> = {}): ReserveLedgerFund {
  return { id: 'emerg', kind: 'emergency', totalAllocated: 0, ...overrides };
}

// The report §5.2 golden pair: two obligations due in July — Seguro coche
// 550.84 (Jul 1) + IBI 126.82 (Jul 15). Annual total 677.66; flat quota
// 677.66 / 12 = 56.47 / mo.
function twoObligations(): ReserveLedgerObligation[] {
  return [
    { recurring: { id: 'seguro', amount: 550.84 }, children: [{ id: 'seguro' }] },
    { recurring: { id: 'ibi', amount: 126.82 }, children: [{ id: 'ibi' }] },
  ];
}

describe('withdrawnByReserve', () => {
  it('counts only reserve_withdrawal lines for a provisioning reserve (never drawdowns)', () => {
    const fund = provisioningFund({ totalAllocated: 1000 });
    const lines: ReserveLedgerLine[] = [
      { amount: -100, purpose: 'reserve_withdrawal', reserveId: 'fund' },
      { amount: -50, purpose: 'provisioning_drawdown', reserveId: 'fund', recurringId: 'seguro' },
      { amount: -30, purpose: 'emergency_fund', reserveId: 'emerg' },
    ];
    expect(withdrawnByReserve(fund, lines)).toBe(100);
  });

  it('counts emergency_fund lines for an emergency reserve, including legacy lines without reserveId', () => {
    const fund = emergencyFund({ totalAllocated: 1000 });
    const lines: ReserveLedgerLine[] = [
      { amount: -70, purpose: 'emergency_fund', reserveId: 'emerg' },
      { amount: -30, purpose: 'emergency_fund' }, // legacy line, no reserveId
      { amount: -10, purpose: 'reserve_withdrawal', reserveId: 'fund' },
    ];
    expect(withdrawnByReserve(fund, lines)).toBe(100);
  });

  it('does not attribute lines belonging to another reserve to this fund', () => {
    const fund = provisioningFund({ totalAllocated: 1000 });
    const lines: ReserveLedgerLine[] = [{ amount: -50, purpose: 'reserve_withdrawal', reserveId: 'other' }];
    expect(withdrawnByReserve(fund, lines)).toBe(0);
  });
});

describe('effectivePool / availableForFund', () => {
  it('is the plan book minus withdrawn, clamped at 0', () => {
    const fund = provisioningFund({ totalAllocated: 1000 });
    const lines: ReserveLedgerLine[] = [{ amount: -300, purpose: 'reserve_withdrawal', reserveId: 'fund' }];
    expect(effectivePool(fund, lines)).toBe(700);

    const over = provisioningFund({ totalAllocated: 100 });
    const overLines: ReserveLedgerLine[] = [{ amount: -300, purpose: 'reserve_withdrawal', reserveId: 'fund' }];
    expect(effectivePool(over, overLines)).toBe(0);
  });

  it('keeps availableForFund provably identical to effectivePool across line sets', () => {
    const fixtures: [ReserveLedgerFund, ReserveLedgerLine[]][] = [
      [provisioningFund({ totalAllocated: 1000 }), [{ amount: -300, purpose: 'reserve_withdrawal', reserveId: 'fund' }]],
      [provisioningFund({ totalAllocated: 50 }), [{ amount: -200, purpose: 'reserve_withdrawal', reserveId: 'fund' }]],
      [provisioningFund({ totalAllocated: 1000 }), []],
      [emergencyFund({ totalAllocated: 400 }), [{ amount: -150, purpose: 'emergency_fund' }]],
      [emergencyFund({ totalAllocated: 100 }), [{ amount: -25, purpose: 'emergency_fund', reserveId: 'emerg' }, { amount: -90, purpose: 'emergency_fund' }]],
    ];
    for (const [fund, lines] of fixtures) {
      expect(availableForFund(fund, lines)).toBe(effectivePool(fund, lines));
    }
  });
});

describe('replayReserved', () => {
  it('is deterministic: identical inputs produce identical reserved/buffer every time', () => {
    const fund = provisioningFund({ totalAllocated: 564.72 });
    const allocations = [
      { amount: 282.36, createdAt: 100 },
      { amount: 282.36, createdAt: 200 },
    ];
    const lines: ReserveLedgerLine[] = [
      { amount: -400, purpose: 'reserve_withdrawal', reserveId: 'fund', createdAt: 300 },
      { amount: -40, purpose: 'provisioning_drawdown', reserveId: 'fund', recurringId: 'seguro', createdAt: 400 },
    ];
    const first = replayReserved(fund, allocations, lines, twoObligations(), today);
    const second = replayReserved(fund, allocations, lines, twoObligations(), today);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it('splits a withdrawal pro-rata, w_o = W · r_o / Σr (report §5.2 worked example, W=400)', () => {
    // Steady state: 10 months of the 56.47/mo flat quota = 564.72 pool, fully
    // attributed to the two obligations by their target share.
    const fund = provisioningFund({ totalAllocated: 564.72 });
    const allocations = [{ amount: 564.72, createdAt: 100 }];
    const lines: ReserveLedgerLine[] = [
      { amount: -400, purpose: 'reserve_withdrawal', reserveId: 'fund', createdAt: 200 },
    ];
    const obligations = twoObligations();

    const rSeguro = (550.84 / 677.66) * 564.72;
    const rIbi = (126.82 / 677.66) * 564.72;
    const sum = rSeguro + rIbi;
    const expectedSeguro = rSeguro - 400 * (rSeguro / sum);
    const expectedIbi = rIbi - 400 * (rIbi / sum);

    const result = replayReserved(fund, allocations, lines, obligations, today);
    // The split of W=400 is exactly w_o = W · r_o / Σr.
    expect(result.reserved['seguro']).toBeCloseTo(expectedSeguro, 4);
    expect(result.reserved['ibi']).toBeCloseTo(expectedIbi, 4);
    // The withdrawal took 325.15 from Seguro and 74.85 from IBI (pool 164.72).
    expect(rSeguro - result.reserved['seguro']).toBeCloseTo(400 * (rSeguro / sum), 4);
    expect(rIbi - result.reserved['ibi']).toBeCloseTo(400 * (rIbi / sum), 4);
    expect(result.reserved['seguro'] + result.reserved['ibi'] + result.buffer).toBeCloseTo(164.72, 4);
  });

  it('never cross-nets: a drawdown on one obligation leaves every other obligation reserved', () => {
    const fund = provisioningFund({ totalAllocated: 400 });
    const obligations: ReserveLedgerObligation[] = [
      { recurring: { id: 'a', amount: 100 }, children: [{ id: 'a' }] },
      { recurring: { id: 'b', amount: 300 }, children: [{ id: 'b' }] },
    ];
    const allocations = [{ amount: 400, createdAt: 100 }];
    const lines: ReserveLedgerLine[] = [
      { amount: -40, purpose: 'provisioning_drawdown', reserveId: 'fund', recurringId: 'a', createdAt: 200 },
    ];

    const result = replayReserved(fund, allocations, lines, obligations, today);
    // Obligation A is drawn down by exactly 40 (100 → 60).
    expect(result.reserved['a']).toBeCloseTo(60, 4);
    // Obligation B is untouched by A's drawdown (no cross-netting).
    expect(result.reserved['b']).toBeCloseTo(300, 4);
  });

  it('reduces the unattributed buffer (never drops) when a drawdown resolves to no known obligation', () => {
    // A dormant reserve (no target) keeps its top-up in the unattributed buffer;
    // a drawdown line whose reference resolves to nothing reduces that buffer
    // instead of any obligation.
    const fund = provisioningFund({ totalAllocated: 400 });
    const obligations: ReserveLedgerObligation[] = [
      { recurring: { id: 'x', amount: 0 }, children: [{ id: 'x' }] },
    ];
    const allocations = [{ amount: 400, createdAt: 100 }];
    const lines: ReserveLedgerLine[] = [
      { amount: -40, purpose: 'provisioning_drawdown', reserveId: 'fund', recurringId: 'ghost', createdAt: 200 },
    ];
    const result = replayReserved(fund, allocations, lines, obligations, today);
    expect(result.reserved['x']).toBe(0);
    expect(result.buffer).toBeCloseTo(360, 4);
  });

  it('falls back to A1’s Σ=0 handling: with no reserved, a withdrawal reduces the buffer, not any obligation', () => {
    const fund = provisioningFund({ totalAllocated: 100 });
    const obligations: ReserveLedgerObligation[] = [
      { recurring: { id: 'x', amount: 0 }, children: [{ id: 'x' }] },
    ];
    const allocations = [{ amount: 100, createdAt: 100 }];
    const lines: ReserveLedgerLine[] = [
      { amount: -50, purpose: 'reserve_withdrawal', reserveId: 'fund', createdAt: 200 },
    ];

    const result = replayReserved(fund, allocations, lines, obligations, today);
    // The obligation has no target (dormant), so no funding is attributed to
    // it (Σ reserved = 0). The 100 top-up sits unattributed; the 50 withdrawal
    // is absorbed by the buffer (100 → 50), and the obligation's reserved is
    // untouched (0).
    expect(result.reserved['x']).toBe(0);
    expect(result.buffer).toBeCloseTo(50, 4);
  });

  it('clamps Σ reserved + buffer to the effective pool after a coarse allocation reset', () => {
    // The `update`-with-allocations op reset totalAllocated to 100 while the
    // ledger still records 500 of top-ups and no withdrawals. The replay must
    // not claim more than the plan book actually holds.
    const fund = provisioningFund({ totalAllocated: 100 });
    const obligations: ReserveLedgerObligation[] = [
      { recurring: { id: 'a', amount: 100 }, children: [{ id: 'a' }] },
      { recurring: { id: 'b', amount: 300 }, children: [{ id: 'b' }] },
    ];
    const allocations = [{ amount: 500, createdAt: 100 }];

    const result = replayReserved(fund, allocations, [], obligations, today);
    const total = result.reserved['a'] + result.reserved['b'] + result.buffer;
    expect(total).toBeCloseTo(effectivePool(fund, []), 4);
    expect(total).toBeCloseTo(100, 4);
    // Distributed in proportion to the targets (100 : 300).
    expect(result.reserved['a']).toBeCloseTo(25, 4);
    expect(result.reserved['b']).toBeCloseTo(75, 4);
  });

  it('attributes a specific drawdown to the owning obligation and nothing else', () => {
    const fund = provisioningFund({ totalAllocated: 677.66 });
    const allocations = [{ amount: 677.66, createdAt: 100 }];
    const lines: ReserveLedgerLine[] = [
      { amount: -126.82, purpose: 'provisioning_drawdown', reserveId: 'fund', recurringId: 'ibi', createdAt: 200 },
    ];
    const result = replayReserved(fund, allocations, lines, twoObligations(), today);
    const rSeguro = (550.84 / 677.66) * 677.66;
    const rIbi = (126.82 / 677.66) * 677.66;
    expect(result.reserved['ibi']).toBeCloseTo(Math.max(0, rIbi - 126.82), 4);
    expect(result.reserved['seguro']).toBeCloseTo(rSeguro, 4);
  });
});
