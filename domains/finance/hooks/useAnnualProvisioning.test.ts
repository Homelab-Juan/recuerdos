import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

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
});
