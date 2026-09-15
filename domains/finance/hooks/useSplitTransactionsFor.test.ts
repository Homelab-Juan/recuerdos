import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const hook = fs.readFileSync(path.resolve(__dirname, 'useSplitTransactionsFor.ts'), 'utf8');
const sheet = fs.readFileSync(path.resolve(__dirname, '../components/bubble/TransactionsSheet.tsx'), 'utf8');
const barrel = fs.readFileSync(path.resolve(__dirname, 'index.ts'), 'utf8');

describe('useSplitTransactionsFor (split read behind a hook)', () => {
  it('owns the splitRepository.listByTransactions read', () => {
    expect(hook).toContain('splitRepository.listByTransactions');
    expect(hook).toContain('export function useSplitTransactionsFor');
  });

  it('is exported from the finance hooks barrel', () => {
    expect(barrel).toContain("export { useSplitTransactionsFor } from './useSplitTransactionsFor'");
  });

  it('keeps TransactionsSheet free of repository reads', () => {
    expect(sheet).toContain('useSplitTransactionsFor(');
    expect(sheet).not.toContain('splitRepository');
    expect(sheet).not.toContain('listByTransactions');
  });
});
