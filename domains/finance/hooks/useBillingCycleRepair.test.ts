import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

const HOOK = 'useBillingCycleRepair.ts';

describe('useBillingCycleRepair (credit-card cycle repair action)', () => {
  it('reads open-cycle status from local SQLite via billingCycleRepository', () => {
    const src = read(HOOK);
    expect(src).toContain("billingCycleRepository.listOpen");
  });

  it('triggers the server repair mutation through the lib convex mutations barrel', () => {
    const src = read(HOOK);
    expect(src).toContain("api.finance.cycleRepair.repairBillingCycle");
    expect(src).toContain("useConvexMutation");
    expect(src).not.toMatch(/from '.\/\.\.\/\.\.\/convex\//);
  });

  it('refreshes local state after the repair via the sync engine', () => {
    const src = read(HOOK);
    expect(src).toContain("getSyncEngine()?.sync()");
  });

  it('is exported from the finance hooks barrel', () => {
    const barrel = read('index.ts');
    expect(barrel).toContain("export { useBillingCycleRepair } from './useBillingCycleRepair'");
  });
});
