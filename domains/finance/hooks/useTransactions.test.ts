import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./useTransactions.ts', import.meta.url), 'utf8');

describe('useTransactions snapshot contract', () => {
  it('keys snapshots by user and every repository filter', () => {
    expect(source).toContain('user:${userId}:finance.transactions:v2:month=${args.monthKey ?? \'all\'}&account=${args.accountId ?? \'all\'}');
    expect(source).toContain('transactionRepository.list(userId, {');
    expect(source).toContain('monthKey: args.monthKey');
    expect(source).toContain('accountId: args.accountId');
  });

  it('uses the shared runtime and preserves stale data semantics', () => {
    expect(source).toContain("import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';");
    expect(source).toContain('useQueryRuntime<TransactionRow[]>(runtimeKey, load, runtimeOptions)');
    expect(source).toContain('queryRuntime.invalidate({ key: runtimeKey })');
    expect(source).toContain('const transactions = snapshot?.data ?? [];');
    expect(source).toContain('const isRefreshing = hasSnapshot && snapshot?.isRefreshing === true;');
    expect(source).not.toContain('useState<TransactionRow[]>');
  });
});
