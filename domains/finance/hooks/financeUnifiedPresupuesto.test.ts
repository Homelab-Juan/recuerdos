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
  it('usePresupuestoActiveTab exports a hook with MMKV persistence', () => {
    const src = read('domains/finance/hooks/usePresupuestoActiveTab.ts');
    expect(src).toContain('getItem');
    expect(src).toContain('setItem');
    expect(src).toContain('finance:presupuesto:active-tab');
    expect(src).toContain("return 'bubbles'");
  });

  it('PillarListView implements the 2-level state machine (pillars / category-list)', () => {
    const src = read('domains/finance/components/presupuesto/PillarListView.tsx');
    expect(src).toContain("kind: 'pillars'");
    expect(src).toContain("kind: 'category-list'");
    expect(src).toContain('PillarCardsView');
    expect(src).toContain('PillarCategoryList');
    expect(src).toContain('onPillarPress');
  });

  it('SharedBadge reads t(finance.shared_badge)', () => {
    const src = read('domains/finance/components/presupuesto/SharedBadge.tsx');
    expect(src).toContain("t('finance.shared_badge')");
  });

  it('PillarCardsView references the four pillars in canonical order', () => {
    const src = read('domains/finance/components/presupuesto/PillarCardsView.tsx');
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

  it('PillarCategoryList implements recursive drill-in via getDrillInRows', () => {
    const src = read('domains/finance/components/presupuesto/PillarCategoryList.tsx');
    // The filter + drill-in logic lives in `pillarListLogic.ts`
    // (tested separately in `pillarListLogic.test.ts`); the
    // component just wires the pillar + the engine's pillar
    // category IDs + the path to the helper, then renders the
    // base row + children. The contract here is that the file
    // still owns the per-pillar filter wiring, the path
    // plumbing, and the row callbacks.
    expect(src).toContain('getDrillInRows');
    expect(src).toContain('pillarCategoryIds');
    expect(src).toContain('path');
    expect(src).toContain('onBack');
    expect(src).toContain('onRowPress');
    expect(src).toContain('applyPillarListR');
    expect(src).toContain("'base'");
    expect(src).toContain("'child'");
  });

  it('PresupuestoScreen wires the 2-way SubTabStrip (no accounts subtab)', () => {
    const src = read('domains/finance/screens/PresupuestoScreen.tsx');
    expect(src).toContain('SubTabStrip');
    expect(src).toContain("t('finance.tab_bubbles')");
    expect(src).toContain("t('finance.tab_planning')");
    expect(src).not.toContain("t('finance.tab_accounts')");
    expect(src).toContain('PlanificacionTabContent');
    expect(src).not.toContain('CuentasTabContent');
  });

  it('finance nav items dropped /finance/planificacion and /finance/cuentas', () => {
    const src = read('domains/finance/constants/navItems.ts');
    expect(src).not.toContain("/finance/planificacion");
    expect(src).not.toContain("/finance/cuentas");
    expect(src).toContain("/finance/presupuesto");
  });

  it('app/finance/ no longer has the standalone planificacion route (cuentas stays for Configuracion menu)', () => {
    expect(existsSync(resolve(ROOT, 'app/finance/planificacion.tsx'))).toBe(false);
    // app/finance/cuentas.tsx remains: it is the destination of the
    // "Cuentas" card inside ConfiguracionScreen, not a standalone navbar
    // entry. The navbar exposes /finance/configuracion which links to it.
    expect(existsSync(resolve(ROOT, 'app/finance/cuentas.tsx'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'app/finance/configuracion.tsx'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'app/finance/tiendas.tsx'))).toBe(true);
  });

  it('i18n keys are present in both locales', () => {
    for (const locale of ['es', 'en']) {
      const src = read(`i18n/${locale}.ts`);
      expect(src).toContain('tab_bubbles:');
      expect(src).toContain('tab_planning:');
      expect(src).toContain('list_view_view_more:');
      expect(src).toContain('list_view_back_to_pillars:');
      expect(src).toContain('list_view_categories_count:');
      expect(src).toContain('list_view_no_categories_for_pillar:');
      expect(src).toContain('goal_kind_label:');
    }
  });
});
