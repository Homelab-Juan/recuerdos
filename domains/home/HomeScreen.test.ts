import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = readFileSync(
  fileURLToPath(new URL('./HomeScreen.tsx', import.meta.url)),
  'utf8',
);

const hookSource = readFileSync(
  fileURLToPath(new URL('./hooks/useHomeData.ts', import.meta.url)),
  'utf8',
);

describe('HomeScreen dashboard contract', () => {
  it('imports the home-data hook and shared UI primitives', () => {
    expect(source).toMatch(/from\s+['"]\.\/hooks\/useHomeData['"]/);
    expect(source).toMatch(/StatCard/);
    expect(source).toMatch(/StatIcon/);
    expect(source).toMatch(/DataCardSection/);
    expect(source).toMatch(/from\s+['"]@\/shared\/ui\/components\/sheets\/Sheet['"]/);
    expect(source).toMatch(/useResponsiveLayout/);
    expect(source).toMatch(/useTheme/);
  });

  it('uses router.push to deep-link to the right routes', () => {
    expect(source).toMatch(/router\.push/);
    expect(source).toContain("'/finance'");
    expect(source).toContain("'/finance/transactions'");
    expect(source).toMatch(/card\.href\s+as\s+any/);
  });

  it('localizes every section header via t(...)', () => {
    expect(source).toContain("t('home.stats.title')");
    expect(source).toContain("t('home.activity.title')");
    expect(source).toContain("t('home.quick_actions.title')");
    expect(source).toContain("t('home.quick_actions.add_transaction')");
    expect(source).toContain("t('home.quick_actions.open_finance')");
  });

  it('does not import from repositories or finance internals', () => {
    expect(source).not.toMatch(/from\s+['"]@\/lib\/repositories\//);
    expect(source).not.toMatch(/from\s+['"]@\/domains\/finance\//);
  });

  it('renders the em-dash placeholder for missing data', () => {
    expect(source).toContain("'—'");
  });

  it('has 8 stat keys wired to the help modal', () => {
    expect(source).toMatch(/'checking'/);
    expect(source).toMatch(/'savings'/);
    expect(source).toMatch(/'fijos'/);
    const callsites = source.match(/setHelpStat\(/g) ?? [];
    expect(callsites.length).toBeGreaterThanOrEqual(8);
  });

  it('has no hardcoded Spanish literals in source', () => {
    expect(source).not.toContain('"Actividad"');
    expect(source).not.toContain('"Resumen"');
    expect(source).not.toContain('"Acciones rápidas"');
    expect(source).not.toContain('"Añadir transacción"');
    expect(source).not.toContain('"Abrir finanzas"');
    expect(source).not.toContain('"ACCIONES RÁPIDAS"');
  });

  it('keeps the useHomeData thin-aggregator + scope-isolation substrings (continuity check)', () => {
    expect(hookSource).toContain('useFinanceDashboard()');
    expect(hookSource).toContain('useHealthHome()');
    expect(hookSource).toContain('setActiveScopeUserId(userId)');
    expect(hookSource).toContain('const scopeIsCurrent = userId !== null && activeScopeUserId === userId');
    expect(hookSource).toContain('metrics: scopeIsCurrent ? card.metrics : card.metrics.map');
    expect(hookSource).toContain('!scopeIsCurrent || finance.isLoading');
    expect(hookSource).not.toContain('dashboardRepository');
    expect(hookSource).not.toContain('useWriteCount');
  });

  it('renders the DA2 mobile summary (MES pair + net-worth line + compact activity + single quick action)', () => {
    expect(source).toContain('useWideLayout');
    expect(source).toContain('isSummary');
    expect(source).toContain('MonthSummarySection');
    expect(source).toContain('NetWorthSummaryLine');
    expect(source).toContain('ActivitySummarySection');
    expect(source).toContain('QuickActionsSingleSection');
    expect(source).toContain('metrics.slice(0, 1)');
  });

  it('drills the summary into /finance (month CTA, net-worth line, compact tiles)', () => {
    expect(source).toContain("router.push('/finance')");
    expect(source).toContain('home.quick_actions.open_finance');
    expect(source).toContain('card.href as any');
  });

  it('composes the cross-domain home renditions (health signal, loan alerts, month net)', () => {
    expect(source).toContain('HealthSignalLine');
    expect(source).toContain('LoanNotificationsLine');
    expect(source).toContain("t('home.health.title')");
    expect(source).toContain("t('home.loan_notifications.title')");
    expect(source).toContain("router.push('/finance/loans')");
    expect(source).toContain('netMonthly');
    expect(source).toContain('healthSignal');
  });

  it('renders the DA2 desktop rendition (4-across stats, centered column, side-by-side sections)', () => {
    expect(source).toContain('isDesktop');
    expect(source).toContain('desktopWrap');
    expect(source).toContain('desktopRow');
    expect(source).toContain('desktopCol');
    expect(source).toContain('maxWidth: 960');
    expect(source).toContain("'23%'");
  });
});