/// <reference types="vite/client" />

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');

function read(rel: string): string {
  const abs = resolve(ROOT, rel);
  if (!existsSync(abs)) return '';
  return readFileSync(abs, 'utf8');
}

describe('useFinanceCategories: local-first categories (Task 3b)', () => {
  it('useFinanceCategories hook file exists', () => {
    expect(existsSync(resolve(ROOT, 'domains/finance/hooks/useFinanceCategories.ts'))).toBe(true);
  });

  it('imports categoryRepository and calls listAll', () => {
    const src = read('domains/finance/hooks/useFinanceCategories.ts');
    expect(src).toContain('categoryRepository');
    expect(src).toContain('listAll');
  });

  it('uses useSwipeableTab for local-first reactivity', () => {
    const src = read('domains/finance/hooks/useFinanceCategories.ts');
    expect(src).toContain('useSwipeableTab');
    expect(src).toContain('refreshKey');
    expect(src).toContain('writeCount');
  });

  it('returns { categories, isLoading } shape', () => {
    const src = read('domains/finance/hooks/useFinanceCategories.ts');
    expect(src).toContain('categories:');
    expect(src).toContain('isLoading');
  });

  it('exported from the hooks barrel', () => {
    const src = read('domains/finance/hooks/index.ts');
    expect(src).toContain('useFinanceCategories');
  });

  it('categoryRepository has listAll function', () => {
    const src = read('lib/repositories/finance/categoryRepository.ts');
    expect(src).toContain('async function listAll');
    expect(src).toContain('listAll');
  });

  it('listAll filters out isSystem categories (matches Convex)', () => {
    const src = read('lib/repositories/finance/categoryRepository.ts');
    expect(src).toContain('!r.isSystem');
  });

  it('listAll does NOT filter by userId (loads all, matching budgetEngine loadCategories)', () => {
    const src = read('lib/repositories/finance/categoryRepository.ts');
    const listAllMatch = src.match(/async function listAll[\s\S]*?^}/m);
    expect(listAllMatch).toBeTruthy();
    const body = listAllMatch![0];
    // listAll should not have a userId filter in its where clause
    expect(body).not.toContain('eq(financeCategories.userId');
  });
});

describe('TransactionsSheet: replaces Convex listCategories with useFinanceCategories (Task 3b)', () => {
  it('imports useFinanceCategories from hooks', () => {
    const src = read('domains/finance/components/bubble/TransactionsSheet.tsx');
    expect(src).toContain('useFinanceCategories');
  });

  it('no longer uses useCachedQuery for listCategories', () => {
    const src = read('domains/finance/components/bubble/TransactionsSheet.tsx');
    expect(src).not.toContain("api['finance/categories'].listCategories");
    expect(src).not.toContain("api as any");
  });

  it('no longer imports useCachedQuery', () => {
    const src = read('domains/finance/components/bubble/TransactionsSheet.tsx');
    expect(src).not.toContain('useCachedQuery');
  });

  it('no longer imports useFinanceScope (was only needed for Convex scope params)', () => {
    const src = read('domains/finance/components/bubble/TransactionsSheet.tsx');
    expect(src).not.toContain('useFinanceScope');
  });
});
