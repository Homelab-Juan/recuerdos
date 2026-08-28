import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const HOOKS_DIR = path.resolve(__dirname);

describe('finance sharing hooks', () => {
  it('exports the new finance sharing hooks from the barrel', () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, 'index.ts'), 'utf-8');

    expect(content).toContain('useVisibleAccounts');
    expect(content).toContain('useSharedAccounts');
    expect(content).toContain('useGrantsForAccount');
    expect(content).toContain('useMyIssuedGrants');
  });

  it('keeps the legacy useAccounts alias pointed at visible accounts', () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, 'useAccounts.ts'), 'utf-8');

    expect(content).toContain('useVisibleAccounts as useAccounts');
  });

  it('uses local repositories for accounts and grants in the sharing hook module', () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, 'useFinanceSharing.ts'), 'utf-8');

    expect(content).toContain('accountRepository');
    expect(content).toContain('grantRepository');
    expect(content).toContain('listGrantsForEntity');
    expect(content).toContain('listMyGrants');
  });

  it('uses query runtime for visible accounts with user-scoped keys and exact scopes', () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, 'useFinanceSharing.ts'), 'utf-8');

    expect(content).toContain('user:${userId}:finance.visible-accounts:v1');
    expect(content).toContain("'finance.visible-accounts:anonymous:v1'");
    expect(content).toContain("scopes: ['finance_accounts', 'share_grants']");
    expect(content).toContain('accountRepository.list(userId)');
    expect(content).toContain('useQueryRuntime<FinanceAccount[]>(runtimeKey, load, runtimeOptions)');
  });

  it('preserves the visible accounts result shape and stale runtime snapshots', () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, 'useFinanceSharing.ts'), 'utf-8');

    expect(content).toContain('accounts: snapshot?.data ?? []');
    expect(content).toContain('isRefreshing: snapshot?.isRefreshing ?? false');
    expect(content).toContain('error: snapshot?.error');
    expect(content).toContain('isLoading: snapshot?.data === undefined');
  });
});
