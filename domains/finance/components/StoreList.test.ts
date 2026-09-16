import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(path.resolve(__dirname, 'StoreList.tsx'), 'utf-8');

describe('StoreList: LA3 list renditions (audit §6.2, proposal §6.8)', () => {
  it('renders a two-column row grid on desktop', () => {
    expect(source).toContain('useWideLayout');
    expect(source).toContain('isDesktop');
    expect(source).toContain("style={isDesktop ? { width: '48.5%' } : undefined}");
  });

  it('renders the mobile summary: header + count, first 3 rows, Ver todo', () => {
    expect(source).toContain('isSummary');
    expect(source).toContain("t('finance.store_count', { count: stores.length })");
    expect(source).toContain('stores.slice(0, 3)');
    expect(source).toContain("t('finance.view_all')");
    expect(source).toContain("t('finance.view_less')");
  });

  it('keeps the + Añadir button visible in both renditions and the empty state', () => {
    expect(source).toContain("+ ${t('finance.add_store')}");
    expect(source).toContain("t('finance.no_stores')");
    expect(source).toContain("EmptyState title={t('finance.no_stores')}");
  });

  it('only offers the Ver todo toggle when more than 3 stores exist', () => {
    expect(source).toContain('isSummary && stores.length > 3');
  });
});
