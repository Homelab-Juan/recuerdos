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

describe('financeUnifiedPresupuesto: file-content contracts', () => {
  it('useBudgetActiveTab defaults to bubbles without KV persistence', () => {
    const src = read('domains/finance/hooks/useBudgetActiveTab.ts');
    // KV persistence intentionally removed for swipe-based design
    expect(src).not.toContain('getItem');
    expect(src).not.toContain('setItem');
    expect(src).toContain("'bubbles'");
  });

  it('useBudgetActiveTab reads and pushes ?tab= through the shared URL tab hook', () => {
    const src = read('domains/finance/hooks/useBudgetActiveTab.ts');
    expect(src).toContain('useUrlTab');
    expect(src).toContain("'/finance/budget'");
    expect(src).toContain("'templates'");
    expect(src).toContain("keepParams: KEEP_PARAMS");
  });

  it('BudgetScreen binds its swipe tabs to the URL-backed active index', () => {
    const src = read('domains/finance/screens/BudgetScreen.tsx');
    expect(src).toContain('<SwipeableTabs activeIndex={activeIndex} onChangeTab={onChangeTab}>');
    expect(src).not.toContain('initialIndex={TAB_INDEX[tab]}');
  });

  it('useBudgetViewMode reads ?view= and preserves ?tab= on change', () => {
    const src = read('domains/finance/hooks/useBudgetViewMode.ts');
    expect(src).toContain('buildQueryHref');
    expect(src).toContain('params.view');
    expect(src).toContain('params.tab');
    expect(src).toContain('router.push');
    expect(src).toContain('VIEW_MODE_KEY');
  });

  it('PillarListView implements the 2-level state machine (pillars / category-list)', () => {
    const src = read('domains/finance/components/budget/PillarListView.tsx');
    expect(src).toContain("kind: 'pillars'");
    expect(src).toContain("kind: 'category-list'");
    expect(src).toContain('PillarCardsView');
    expect(src).toContain('PillarCategoryList');
    expect(src).toContain('onPillarPress');
  });

  it('SharedBadge reads t(finance.shared_badge)', () => {
    const src = read('domains/finance/components/budget/SharedBadge.tsx');
    expect(src).toContain("t('finance.shared_badge')");
  });

  it('PillarCardsView references the four pillars in canonical order', () => {
    const src = read('domains/finance/components/budget/PillarCardsView.tsx');
    expect(src).toContain("'income'");
    expect(src).toContain("'expense'");
    expect(src).toContain("'savings'");
    expect(src).toContain("'investment'");
    // Canonical order: income, expense, savings, investment.
    const incomeIdx = src.indexOf("'income'");
    const expenseIdx = src.indexOf("'expense'");
    const savingsIdx = src.indexOf("'savings'");
    const investmentIdx = src.indexOf("'investment'");
    expect(incomeIdx).toBeGreaterThan(0);
    expect(expenseIdx).toBeGreaterThan(incomeIdx);
    expect(savingsIdx).toBeGreaterThan(expenseIdx);
    expect(investmentIdx).toBeGreaterThan(savingsIdx);
  });

  it('PillarCategoryList consumes the shared hook-provided getDrillInRows', () => {
    const src = read('domains/finance/components/budget/PillarCategoryList.tsx');
    // The filter + drill-in logic now lives in the shared
    // `useBudgetPillarViewData` hook; the component receives
    // `getDrillInRows` and only renders the base row + children.
    expect(src).toContain('getDrillInRows');
    expect(src).toContain('path');
    expect(src).toContain('onBack');
    expect(src).toContain('onRowPress');
    expect(src).toContain("'base'");
    expect(src).toContain("'child'");
    // The component no longer applies overrides itself or
    // computes the per-pillar category ID set.
    expect(src).not.toContain('applyLeafROverride');
    expect(src).not.toContain('pillarCategoryIds');
    expect(src).not.toContain('applyPillarListR');
  });

  it('BudgetScreen wires the 2-way SwipeableTabs (no recurrentes/accounts/prestamos subtab)', () => {
    const src = read('domains/finance/screens/BudgetScreen.tsx');
    expect(src).toContain('SwipeableTabs');
    expect(src).toContain('SwipeableTabs.Screen');
    expect(src).toContain("t('finance.tab_bubbles')");
    expect(src).toContain("t('finance.tab_plantillas')");
    expect(src).not.toContain("t('finance.tab_recurrentes')");
    expect(src).not.toContain("t('finance.tab_prestamos')");
    expect(src).not.toContain("t('finance.tab_planning')");
    expect(src).not.toContain("t('finance.tab_budgets')");
    expect(src).not.toContain("t('finance.tab_accounts')");
    expect(src).toContain('BudgetTabContent');
    expect(src).not.toContain('CuentasTabContent');
  });

  it('BudgetScreen renders each SwipeableTabs screen with its content', () => {
    const src = read('domains/finance/screens/BudgetScreen.tsx');
    expect(src).not.toContain('section="recurring"');
    expect(src).not.toContain('section="loans"');
    expect(src).not.toContain('prestamosContent');
    expect(src).not.toContain("tab === 'prestamos'");
    expect(src).toContain('bubblesContent');
    expect(src).toContain('plantillasContent');
    expect(src).not.toContain('recurrentesContent');
    expect(src).not.toContain('PlanningTabContent');
  });

  it('finance nav items dropped /finance/planificacion; Cuentas chip points at /finance/accounts', () => {
    const src = read('domains/finance/constants/navItems.ts');
    expect(src).not.toContain("/finance/planificacion");
    // Finding #6: /finance/configuration retired in favor of /finance/accounts.
    expect(src).not.toContain("/finance/configuration");
    expect(src).toContain("/finance/accounts");
    expect(src).toContain("/finance/budget");
  });

  it('app/finance/ no longer has the standalone planificacion route (configuration is a redirect)', () => {
    expect(existsSync(resolve(ROOT, 'app/finance/planificacion.tsx'))).toBe(false);
    // app/finance/accounts.tsx is the surviving "Cuentas" destination;
    // app/finance/configuration.tsx remains only as a Redirect to it.
    expect(existsSync(resolve(ROOT, 'app/finance/accounts.tsx'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'app/finance/configuration.tsx'))).toBe(true);
    expect(read('app/finance/configuration.tsx')).toContain('Redirect');
    expect(existsSync(resolve(ROOT, 'app/finance/stores.tsx'))).toBe(true);
  });

  it('i18n keys are present in both locales', () => {
    for (const locale of ['es', 'en']) {
      const src = read(`i18n/${locale}.ts`);
      expect(src).toContain('tab_bubbles:');
      expect(src).toContain('tab_recurrentes:');
      expect(src).toContain('tab_plantillas:');
      expect(src).not.toContain('tab_planning:');
      expect(src).not.toContain('tab_budgets:');
      expect(src).toContain('list_view_view_more:');
      expect(src).toContain('list_view_back_to_pillars:');
      expect(src).toContain('list_view_categories_count:');
      expect(src).toContain('list_view_no_categories_for_pillar:');
      expect(src).toContain('goal_kind_label:');
    }
  });
});
