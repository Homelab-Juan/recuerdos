import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(__dirname, 'OverviewScreen.tsx'), 'utf8');

describe('Overview monthly calendar integration', () => {
  it('keeps the calendar action and uses the month-level dashboard selector', () => {
    expect(source).toContain('open_month_calendar');
    expect(source).toContain('BudgetCalendarView');
    expect(source).toContain('overview.monthKey');
    expect(source).not.toContain('overview.todayExpenses');
    expect(source).not.toContain('overview.selectedDayExpenses');
  });
});

describe('Overview screen visual contract', () => {
  it('imports the lucide icons used for the section badges', () => {
    expect(source).toMatch(/import\s*\{[\s\S]*?\bWallet\b[\s\S]*?\}\s+from\s+'lucide-react-native'/);
    expect(source).toMatch(/import\s*\{[\s\S]*?\bCalendar\b[\s\S]*?\}\s+from\s+'lucide-react-native'/);
    expect(source).toMatch(/import\s*\{[\s\S]*?\bLandmark\b[\s\S]*?\}\s+from\s+'lucide-react-native'/);
    expect(source).toMatch(/import\s*\{[\s\S]*?\bReceipt\b[\s\S]*?\}\s+from\s+'lucide-react-native'/);
    expect(source).toMatch(/import\s*\{[\s\S]*?\bArrowRight\b[\s\S]*?\}\s+from\s+'lucide-react-native'/);
    expect(source).toMatch(/import\s*\{[\s\S]*?\bInfo\b[\s\S]*?\}\s+from\s+'lucide-react-native'/);
  });

  it('renders the consolidated hero financial health card without redundant top summary bar', () => {
    expect(source).not.toContain('topSummaryWrapper');
    // DA2 mobile summary (proposal §6.2) intentionally introduces a compact
    // styles.summaryCard for narrow viewports — distinct from the legacy bar.
    expect(source).toContain('styles.summaryCard');
    expect(source).toContain('finance.total_balance');
    expect(source).toContain('finance.total');
    expect(source).toContain('finance.balance_checking_net');
    expect(source).toContain('finance.balance_savings');
    expect(source).toContain('overview_view_accounts');
  });

  it('does not reference the legacy StatCard/StatIcon primitives', () => {
    expect(source).not.toMatch(/StatCard|StatIcon/);
  });

  it('renders four section cards each using styles.sectionCard + cardHeader + metricsGrid', () => {
    const sectionCardOccurrences = source.match(/<DataCardSection[^>]*style=\{styles\.sectionCard\}/g) ?? [];
    expect(sectionCardOccurrences.length).toBe(4);
    expect(source.match(/styles\.cardHeader/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect(source.match(/styles\.metricsGrid/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect(source).toContain('finance.total_balance');
    expect(source).toContain('finance.month');
    expect(source).toContain('finance.loans_total_label');
    expect(source).toContain('finance.recurring_title');
  });

  it('TOTAL card pushes to /finance/accounts and exposes the checking help action', () => {
    expect(source).toContain("router.push('/finance/accounts')");
    expect(source).toContain('overview_view_accounts');
    expect(source).toContain("setHelpStat('checking')");
  });

  it('MES card opens the BudgetCalendarView sheet from its header', () => {
    expect(source).toContain("setCalendarVisible(true)");
    expect(source).toContain('open_month_calendar');
    expect(source).toContain('BudgetCalendarView');
  });

  it('PRÉSTAMOS card pushes to /finance/recurrentes', () => {
    expect(source).toContain("router.push('/finance/recurrentes')");
    expect(source).toContain('overview_view_loans');
  });

  it('RECURRENTES card pushes to /finance/recurrentes with the recurring arrow label', () => {
    expect(source).toContain("router.push('/finance/recurrentes')");
    expect(source).toContain('overview_view_recurring');
  });

  it('renders two progress bars (MES budget + RECURRENTES actual/budget)', () => {
    const occurrences = source.match(/progressContainer/g) ?? [];
    expect(occurrences.length).toBeGreaterThanOrEqual(3); // 2 in JSX + 1 in StyleSheet
    expect(source).toContain('overview_budget_consumed');
    expect(source).toContain('overview_recurring_budget_used');
  });

  it('keeps the early-return ScreenSkeleton for isLoading && !hasData', () => {
    expect(source).toMatch(/isLoading\s*&&\s*!hasData[\s\S]*?<ScreenSkeleton\s+rows=\{3\}\s*\/>/);
  });

  it('renders the DA2 mobile summary (SALDO TOTAL + Disponible, burn line, last-3 rows, Ver todo)', () => {
    expect(source).toContain('useWideLayout');
    expect(source).toContain('isSummary');
    expect(source).toContain('OverviewSummary');
    expect(source).toContain('finance.overview_month_burn_line');
    expect(source).toContain('recentTransactions.slice(0, 3)');
    expect(source).toContain("router.push('/finance?tab=movements'");
    expect(source).toContain("t('finance.view_all')");
    expect(source).toContain("t('finance.view_less')");
  });

  it('renders the DA2 desktop rendition (62/38 two-column full detail)', () => {
    expect(source).toContain('isDesktop');
    expect(source).toContain('desktopMain');
    expect(source).toContain('desktopRail');
    expect(source).toContain('flex: 62');
    expect(source).toContain('flex: 38');
  });
  it('reduces the help map to 8 keys (no savings/investments/fijos/recurring_budget entries)', () => {
    const helpBlock = source.match(/activeHelp\s*=\s*helpStat[\s\S]*\}\s+as\s+Record/);
    expect(helpBlock).not.toBeNull();
    const body = helpBlock?.[0] ?? '';
    expect(body).toContain('checking');
    expect(body).toContain('available');
    expect(body).toContain('income');
    expect(body).toContain('expense');
    expect(body).toContain('credit');
    expect(body).toContain('loans_total');
    expect(body).toContain('loans_monthly');
    expect(body).toContain('recurring_actual');
    expect(body).not.toContain('savings:');
    expect(body).not.toContain('investments:');
    expect(body).not.toContain('fijos:');
    expect(body).not.toContain('recurring_budget:');
  });
});
