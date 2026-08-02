import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const COMPONENT = path.resolve(__dirname, 'FiltersSheet.tsx');

const source = fs.readFileSync(COMPONENT, 'utf-8');

describe('FiltersSheet: local-first data sources (doc 18, Component 1)', () => {
  it('no longer imports useCachedQuery', () => {
    expect(source).not.toContain('useCachedQuery');
  });

  it('no longer reads accounts from Convex', () => {
    expect(source).not.toContain("api['finance/accounts'].listAccounts");
  });

  it('no longer reads categories from Convex', () => {
    expect(source).not.toContain("api['finance/categories'].listCategories");
  });

  it('no longer imports useFinanceScope (was only needed for Convex scope params)', () => {
    expect(source).not.toContain('useFinanceScope');
  });

  it('no longer imports the api object from lib/convex/queries', () => {
    expect(source).not.toMatch(/import \{ [^}]*\bapi\b[^}]*\} from '@\/lib\/convex\/queries'/);
  });

  it('imports and uses useVisibleAccounts for the account options', () => {
    expect(source).toContain("import { useVisibleAccounts } from '../../hooks/useFinanceSharing'");
    expect(source).toContain('useVisibleAccounts()');
  });

  it('imports and uses useFinanceCategories for the category options', () => {
    expect(source).toContain("import { useFinanceCategories } from '../../hooks/useFinanceCategories'");
    expect(source).toContain('useFinanceCategories()');
  });

  it('keeps the stores-local useStores path untouched', () => {
    expect(source).toContain("import { useStores } from '../../hooks/useStores'");
    expect(source).toContain('useStores()');
  });

  it('keeps flattenCategoryTree for the nested category picker', () => {
    expect(source).toContain('flattenCategoryTree');
  });
});
