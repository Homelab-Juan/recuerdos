// ── Year Grid summary block ────────────────────────────────────────────────
//
// The 5 read-only summary rows at the top of the Year Budget
// Grid View. Per the locked-in formulas:
//   - Ingresos      = Σ `node.planned` over income rules.
//   - Ahorro        = Σ `node.planned` over savings rules.
//   - Total estable = Σ `node.planned` over expense rules
//                     (includes `kind: "one_month"`, excludes
//                     `kind: "goal"`).
//   - Préstamos     = year-aware loan projection
//                     (each loan only counts in its covered months).
//   - Sobra         = Ingresos − Total estable − Préstamos.
//
// All values are read-only — they recompute from the
// underlying budget and recurring data; the user can never
// edit them directly. Empty rows (zero) render as the em-dash
// sentinel, consistent with the year-grid cell convention.

import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Body, Caption } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';

import type {
  BudgetYearGrid,
} from '../../hooks/useBudgetYearGrid';
import type { YearlyLoansSummary } from '../../hooks/useFinanceLoansSummary';
import { formatFinanceAmount } from '../../utils';
import { computePillarYearTotals } from './yearGridSummary';

export type SummaryBlockProps = {
  grid: BudgetYearGrid;
  loans: YearlyLoansSummary | undefined;
};

function SummaryRow({
  label,
  amount,
  amountColor,
}: {
  label: string;
  amount: number;
  amountColor?: 'text' | 'success' | 'danger' | 'subtext';
}) {
  return (
    <View style={styles.row}>
      <Body>{label}</Body>
      <Body color={amountColor ?? 'text'} style={styles.rowAmount}>
        {formatFinanceAmount(amount)}
      </Body>
    </View>
  );
}

function SummarySubtitle({ children }: { children: string }) {
  return (
    <Caption color="subtext" style={styles.subtitle}>
      {children}
    </Caption>
  );
}

export function SummaryBlock({ grid, loans }: SummaryBlockProps) {
  const { colors } = useTheme();
  const totals = useMemo(() => computePillarYearTotals(grid), [grid]);
  const prestamos = loans?.yearTotal ?? 0;
  const sobra = totals.income - totals.expense - prestamos;

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <SummarySubtitle>{t('finance.year_grid_title')}</SummarySubtitle>
      <SummaryRow
        label={t('finance.year_grid_summary_income')}
        amount={totals.income}
        amountColor="success"
      />
      <SummaryRow
        label={t('finance.year_grid_summary_savings')}
        amount={totals.savings}
      />
      <SummaryRow
        label={t('finance.year_grid_summary_stable')}
        amount={totals.expense}
        amountColor="danger"
      />
      <SummaryRow
        label={t('finance.year_grid_summary_loans')}
        amount={prestamos}
        amountColor="danger"
      />
      <View style={styles.divider} />
      <SummaryRow
        label={t('finance.year_grid_summary_leftover')}
        amount={sobra}
        amountColor={sobra >= 0 ? 'success' : 'danger'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    gap: 6,
  },
  subtitle: {
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rowAmount: {
    fontVariant: ['tabular-nums'],
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(0,0,0,0.06)',
    marginVertical: 4,
  },
});
