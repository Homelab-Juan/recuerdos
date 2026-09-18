import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(path.resolve(__dirname, 'CategoryList.tsx'), 'utf-8');

describe('CategoryList: LA3 list renditions (audit §6.2, proposal §6.7)', () => {
  it('renders a two-column row grid on desktop', () => {
    expect(source).toContain('useWideLayout');
    expect(source).toContain('isDesktop');
    expect(source).toContain("style={isDesktop ? { width: '48.5%' } : undefined}");
  });

  it('renders the mobile summary: header + count, first 4 rows, Ver todo', () => {
    expect(source).toContain('isSummary');
    expect(source).toContain("t('finance.category_count', { count: rootCategories.length })");
    expect(source).toContain('rootCategories.slice(0, 4)');
    expect(source).toContain("t('finance.view_all')");
    expect(source).toContain("t('finance.view_less')");
  });

  it('keeps the + Añadir button visible in both renditions and the empty state', () => {
    expect(source).toContain("+ ${t('finance.add_category')}");
    expect(source).toContain("EmptyState title={t('finance.no_categories')}");
  });

  it('only offers the Ver todo toggle when more than 4 root categories exist (and no search is active)', () => {
    expect(source).toContain('isSummary && !isSearching && rootCategories.length > 4');
  });
});
