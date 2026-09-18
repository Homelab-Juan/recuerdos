import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SCREEN = path.resolve(__dirname, 'TransactionsScreen.tsx');

const source = fs.readFileSync(SCREEN, 'utf-8');

describe('TransactionsScreen: shift cycle boundary write (doc 19, Component 3)', () => {
  it('invokes the shift with a plain { cycleId, deltaDays } argument (no Convex Id cast)', () => {
    expect(source).toContain('await shiftCycleBoundary({ cycleId, deltaDays })');
  });

  it('does not cast cycleId to any for the shift call', () => {
    expect(source).not.toContain('cycleId: cycleId as any');
  });

  it('does not reference the Convex cycleBoundaryShift mutation anywhere', () => {
    expect(source).not.toContain('api.finance.cycleBoundaryShift');
    expect(source).not.toContain('useConvexMutation');
  });

  it('receives shiftCycleBoundary from the local useTransactionLedger hook', () => {
    expect(source).toContain('shiftCycleBoundary,');
    expect(source).toContain('} = useTransactionLedger(ledgerFilters);');
  });

  it('renders boundary dates as standalone timeline sections without transactions', () => {
    expect(source).toContain('const boundarySections = [...cycleEndDayMap.keys()]');
    expect(source).toContain("!visibleDayKeys.has(dayKey)");
    expect(source).toContain('section.data.length > 0');
  });
});

describe('TransactionsScreen: LA2 list renditions (audit §6.2, proposal §6.2)', () => {
  it('renders the mobile summary: scope + filter chips, 10 latest compact rows, Ver todos', () => {
    expect(source).toContain('useWideLayout');
    expect(source).toContain('isSummary');
    expect(source).toContain('items.length >= 10');
    expect(source).toContain("t('finance.view_all')");
    expect(source).toContain('summaryItems');
    expect(source).toContain('compact');
  });

  it('caps the summary at the first 10 rows of the filtered (newest-first) sections', () => {
    expect(source).toContain('const summaryItems = useMemo');
    expect(source).toContain('if (items.length >= 10) return items;');
  });

  it('keeps the full list on desktop with full rows and the compact rows on mobile', () => {
    expect(source).toContain('compact={isSummary}');
    expect(source).not.toContain('compact={wide}');
  });

  it('offers Ver menos to return from the mobile full list to the summary', () => {
    expect(source).toContain("t('finance.view_less')");
    expect(source).toContain('setShowFull(false)');
  });

  it('hides the running balance and the cycle-attribution badge on compact rows', () => {
    const row = fs.readFileSync(
      path.resolve(__dirname, '../components/transactions/FinanceTransactionRow.tsx'),
      'utf-8',
    );
    expect(row).toContain('compact');
    expect(row).toContain('!compact && !tx.isSplitChild && tx.runningBalanceAfter !== undefined');
    expect(row).toContain('!compact && (tx.excludeFromBudget || tx.cycleAttributionStatus)');
  });

  it('forwards the compact flag through ExpandableSplitRow', () => {
    const splitRow = fs.readFileSync(
      path.resolve(__dirname, '../components/transactions/ExpandableSplitRow.tsx'),
      'utf-8',
    );
    expect(splitRow).toContain('compact={compact}');
  });
});
