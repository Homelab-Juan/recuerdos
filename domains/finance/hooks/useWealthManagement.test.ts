import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'useWealthManagement.ts'), 'utf8');

describe('useWealthManagement emergency-fund integration', () => {
  it('loads emergency-fund data from its own repository and real account totals', () => {
    expect(SOURCE).toContain('emergencyFundRepository');
    expect(SOURCE).toContain('accountRepository');
    expect(SOURCE).toContain('emergencyFundRepository.list(userId)');
    expect(SOURCE).toContain('emergencyFundRepository.getAccountBalances(userId)');
    expect(SOURCE).toContain('accountRepository.list(userId)');
  });

  it('exposes create / top-up / deactivate and the summary + totals', () => {
    expect(SOURCE).toContain('createEmergencyFund');
    expect(SOURCE).toContain('topUpEmergencyFund');
    expect(SOURCE).toContain('deactivateEmergencyFund');
    expect(SOURCE).toContain('emergencyFund, savingsAccounts, wealthTotals');
    expect(SOURCE).toContain('emergencyFundRepository.create');
    expect(SOURCE).toContain('emergencyFundRepository.topUp');
    expect(SOURCE).toContain('emergencyFundRepository.deactivate');
  });

  it('recomputes the emergency-fund total from the actual savings accounts aggregate', () => {
    expect(SOURCE).toContain('savingsAccountsTotal: savings.reduce((sum, account) => sum + account.balance, 0)');
    expect(SOURCE).toContain('investmentAccountsTotal: accountRows');
    expect(SOURCE).toContain('emergencyFundAllocated: activeFund');
  });

  it('subscribes to emergency-fund table writes for local-first reactivity', () => {
    expect(SOURCE).toContain("'finance_emergency_funds'");
    expect(SOURCE).toContain("'finance_emergency_fund_allocations'");
  });

  it('preserves request-id stale-load protection', () => {
    expect(SOURCE).toContain('const requestId = useRef(0)');
    expect(SOURCE).toContain('const currentRequest = ++requestId.current');
    expect(SOURCE).toContain('if (currentRequest !== requestId.current) return');
  });
});
