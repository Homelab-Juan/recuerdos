import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const COMPONENT = path.resolve(__dirname, 'CategoryTransactionsModal.tsx');

const source = fs.readFileSync(COMPONENT, 'utf-8');

describe('CategoryTransactionsModal: local-first data sources (doc 18, Component 2)', () => {
  it('no longer imports useCachedQuery', () => {
    expect(source).not.toContain('useCachedQuery');
  });

  it('no longer reads categories from Convex', () => {
    expect(source).not.toContain("api['finance/categories'].listCategories");
  });

  it('no longer reads recurring from Convex', () => {
    expect(source).not.toContain('api["finance/recurring"].listRecurring');
  });

  it('no longer casts the api object through any', () => {
    expect(source).not.toContain('api as any');
  });

  it('no longer imports useFinanceScope (was only needed for Convex scope params)', () => {
    expect(source).not.toContain('useFinanceScope');
  });

  it('imports and uses useFinanceCategories for the category data', () => {
    expect(source).toContain('useFinanceCategories');
    expect(source).toContain('useFinanceCategories()');
  });

  it('imports and uses useRecurringStatus for the pending-recurring data', () => {
    expect(source).toContain('useRecurringStatus');
    expect(source).toContain('useRecurringStatus(monthKey)');
  });

  it('feeds pendingRecurring from the local recurring rows', () => {
    expect(source).toContain('if (!recurring) return [];');
  });

  it('includes loan-linked recurring rows in pending cards', () => {
    expect(source).not.toContain('if (r.loanId) return false;');
  });
});
