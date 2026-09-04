import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth', () => ({ useCurrentUserId: () => null }));
vi.mock('@/lib/repositories', () => ({
  emergencyFundRepository: {},
  recurringRepository: {},
  wealthRepository: {},
}));
vi.mock('@/shared/ui/components', () => ({
  useSwipeableTab: () => ({ refreshKey: 0, writeCount: 0 }),
}));

import { buildAnnualProvisioning } from './useAnnualProvisioning';
import { drawdownOfferFor, provisioningFlagFor } from '../utils/partialDrawdown';
import type { EmergencyFund, EmergencyFundAllocation } from '@/lib/types/finance';
import type { Recurring } from '@/lib/types/finance';
import type { ProvisioningObligation } from '@/lib/repositories/finance/recurringRepository';
import type { WealthAllocationLine } from '@/lib/types/wealth';

const source = fs.readFileSync(path.resolve(__dirname, 'useAnnualProvisioning.ts'), 'utf8');

describe('useAnnualProvisioning contract', () => {
  it('returns the A1 annual provisioning shape and uses local pure calculations', () => {
    expect(source).toContain('heroQuota');
    expect(source).toContain('averageQuota');
    expect(source).toContain('yearPlan');
    expect(source).toContain('sumMonthlyQuotas');
    expect(source).toContain('quotaForTarget');
    expect(source).toContain('targetQuota');
    expect(source).toContain('irregularYearPlan');
    expect(source).toContain('recurringRepository.listProvisioningObligations');
    expect(source).not.toContain('api.');
  });

  it('replays provisioning reserve data and invalidates on reserve-ledger writes', () => {
    expect(source).toContain("getActiveByKind(userId, 'provisioning')");
    expect(source).toContain('emergencyFundRepository.listAllocations');
    expect(source).toContain('wealthRepository.listReserveLedgerLines');
    expect(source).toContain('replayReserved');
    expect(source).toContain("'finance_emergency_funds'");
    expect(source).toContain("'finance_emergency_fund_allocations'");
    expect(source).toContain("'finance_wealth_allocations'");
  });
});

type RecurringRow = Recurring & { id: string };

const item = (id: string, amount: number, name = id): RecurringRow => ({
  id,
  userId: 'user' as Recurring['userId'],
  accountId: 'account' as Recurring['accountId'],
  categoryId: 'category' as Recurring['categoryId'],
  name,
  amount,
  kind: 'expense',
  frequency: 'yearly',
  dayOfMonth: 1,
  monthOfYear: 7,
  hour: 0,
  isActive: true,
  createdAt: 0,
  updatedAt: 0,
});

const fund = (totalAllocated: number): EmergencyFund => ({
  id: 'reserve' as EmergencyFund['id'],
  userId: 'user' as EmergencyFund['userId'],
  name: 'Gastos anuales',
  kind: 'provisioning',
  targetAmount: 600,
  totalAllocated,
  isActive: true,
  createdAt: 0,
  updatedAt: 0,
});

const allocation = (amount: number, createdAt = 100): EmergencyFundAllocation => ({
  id: 'allocation' as EmergencyFundAllocation['id'],
  userId: 'user' as EmergencyFundAllocation['userId'],
  emergencyFundId: 'reserve' as EmergencyFundAllocation['emergencyFundId'],
  accountId: 'account' as EmergencyFundAllocation['accountId'],
  amount,
  createdAt,
  updatedAt: createdAt,
});

const ledgerLine = (
  purpose: WealthAllocationLine['purpose'],
  amount: number,
  createdAt: number,
  recurringId?: string,
): WealthAllocationLine => ({
  id: `line-${createdAt}`,
  pillar: 'savings',
  purpose,
  amount,
  reserveId: 'reserve',
  ...(recurringId ? { recurringId } : {}),
  order: 0,
  createdAt,
});

function groups(): ProvisioningObligation[] {
  const seguro = item('seguro', 500, 'Seguro');
  const ibi = item('ibi', 100, 'IBI');
  return [
    { parent: seguro, children: [seguro] },
    { parent: ibi, children: [ibi] },
  ];
}

describe('buildAnnualProvisioning reserve-ledger integration', () => {
  it('passes top-up coverage into cycles, partial drawdown, and the chip', () => {
    const obligations = groups();
    const today = new Date('2026-06-30T00:00:00Z');
    const data = buildAnnualProvisioning({
      groups: obligations,
      fund: fund(300),
      allocations: [allocation(300)],
      lines: [],
      today,
      year: 2026,
    });
    const seguro = data.obligations[0]!;

    // replayReserved attributes the 300 top-up 5:1 by obligation target.
    expect(seguro.reserved).toBeCloseTo(250, 6);
    expect(seguro.cycle.state).toBe('catch_up');
    expect(seguro.cycle.partialDrawdown).toEqual({ covered: 250, fromAccount: 250 });
    expect(drawdownOfferFor(seguro.cycle, 500)).toEqual({
      amount: 250,
      noCoverage: false,
      remainder: 250,
    });
    expect(provisioningFlagFor(seguro.cycle)).toEqual({
      state: 'catch_up',
      gap: 250,
      tone: 'primary',
    });
    expect(data.heroQuota).toBeCloseTo(300, 6);
  });

  it('keeps the unfunded fresh-reserve path equivalent to no reserve', () => {
    const obligations = groups();
    const today = new Date('2026-06-01T00:00:00Z');
    const fresh = buildAnnualProvisioning({
      groups: obligations,
      fund: fund(0),
      allocations: [],
      lines: [],
      today,
      year: 2026,
    });
    const noReserve = buildAnnualProvisioning({
      groups: obligations,
      fund: null,
      allocations: [],
      lines: [],
      today,
      year: 2026,
    });

    expect(fresh.obligations.every((obligation) => obligation.reserved === 0)).toBe(true);
    expect(fresh.heroQuota).toBe(noReserve.heroQuota);
    expect(fresh.targetQuota).toBe(noReserve.targetQuota);
    expect(fresh.obligations.map(({ cycle }) => cycle)).toEqual(noReserve.obligations.map(({ cycle }) => cycle));
  });

  it('consumes W=400 pro-rata withdrawal replay without cross-netting', () => {
    const seguro = item('seguro', 550.84, 'Seguro');
    const ibi = item('ibi', 126.82, 'IBI');
    const obligations: ProvisioningObligation[] = [
      { parent: seguro, children: [seguro] },
      { parent: ibi, children: [ibi] },
    ];
    const data = buildAnnualProvisioning({
      groups: obligations,
      fund: fund(564.72),
      allocations: [allocation(564.72)],
      lines: [ledgerLine('reserve_withdrawal', -400, 200)],
      today: new Date('2026-06-01T00:00:00Z'),
      year: 2026,
    });
    const rSeguro = (550.84 / 677.66) * 564.72;
    const rIbi = (126.82 / 677.66) * 564.72;
    const seguroAfter = rSeguro - 400 * (rSeguro / (rSeguro + rIbi));
    const ibiAfter = rIbi - 400 * (rIbi / (rSeguro + rIbi));

    expect(data.obligations[0]?.reserved).toBeCloseTo(seguroAfter, 4);
    expect(data.obligations[1]?.reserved).toBeCloseTo(ibiAfter, 4);
    expect(data.obligations[0]?.cycle.plannedMonthly).toBeCloseTo(550.84 - seguroAfter, 4);
    expect(data.obligations[1]?.cycle.plannedMonthly).toBeCloseTo(126.82 - ibiAfter, 4);
    expect(data.heroQuota).toBeCloseTo((550.84 - seguroAfter) + (126.82 - ibiAfter), 4);
  });
});
