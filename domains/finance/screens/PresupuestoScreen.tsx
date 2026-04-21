import { getLocale, t } from '@/i18n';
import { Body, Button, Caption, Micro, ThemedCard, TitleXL } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFinanceDashboard } from '../hooks';

function formatMonthYear(date: Date, month: 'short' | 'long' = 'short') {
  return new Intl.DateTimeFormat(getLocale(), { month, year: 'numeric' }).format(date);
}

type PlanRow = {
  monthKey: string;
  categoryId: string;
  categoryName: string;
  planned: number;
  actual: number;
  delta: number;
};

type PlanEntry = {
  id: string;
  name?: string;
  categoryName?: string;
  amount: number;
  kind?: string;
};

function ProgressBar({ ratio, over }: { ratio: number; over: boolean }) {
  const { colors } = useTheme();
  const clampedRatio = Math.min(ratio, 1);
  return (
    <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
      <View
        style={[
          styles.progressFill,
          {
            width: `${Math.round(clampedRatio * 100)}%`,
            backgroundColor: over ? colors.danger : colors.success,
          },
        ]}
      />
    </View>
  );
}

function SavingsProgressBar({ ratio }: { ratio: number }) {
  const { colors } = useTheme();
  const clampedRatio = Math.min(ratio, 1);
  return (
    <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
      <View
        style={[
          styles.progressFill,
          {
            width: `${Math.round(clampedRatio * 100)}%`,
            backgroundColor: colors.accent,
          },
        ]}
      />
    </View>
  );
}

function CategoryBudgetRow({ row }: { row: PlanRow }) {
  const { colors } = useTheme();
  const over = row.actual > row.planned;
  const ratio = row.planned > 0 ? row.actual / row.planned : 0;

  return (
    <ThemedCard style={styles.budgetRow}>
      <View style={styles.budgetRowTop}>
        <View style={styles.budgetRowLeft}>
          <Body style={styles.budgetName}>{row.categoryName}</Body>
          <Caption color="subtext" style={styles.budgetMeta}>{t('finance.expense_monthly')}</Caption>
        </View>
        <View style={styles.budgetRowRight}>
          <Body style={styles.budgetActual}>
            €{row.actual.toFixed(2).replace('.', ',')}
          </Body>
          <Caption color="subtext" style={styles.budgetPlanned}>
            de €{row.planned.toFixed(2).replace('.', ',')}
          </Caption>
        </View>
      </View>
      <ProgressBar ratio={ratio} over={over} />
    </ThemedCard>
  );
}

function RecurringRow({ plan }: { plan: PlanEntry }) {
  const { colors } = useTheme();
  const isSaving = plan.kind === 'saving';
  const kindLabel = plan.kind === 'loan'
    ? t('finance.loan_monthly')
    : plan.kind === 'saving'
    ? t('finance.saving_monthly')
    : t('finance.recurring_monthly');

  return (
    <ThemedCard style={styles.budgetRow}>
      <View style={styles.budgetRowTop}>
        <View style={styles.budgetRowLeft}>
          <Body style={styles.budgetName}>
            {plan.name ?? plan.categoryName ?? t('finance.plan_singular')}
          </Body>
          <Caption color="subtext" style={styles.budgetMeta}>{kindLabel}</Caption>
        </View>
        <View style={styles.budgetRowRight}>
          <Body style={styles.budgetActual}>
            €{(plan.amount ?? 0).toFixed(2).replace('.', ',')}
          </Body>
          {plan.amount > 0 && (
            <Caption color="subtext" style={styles.budgetPlanned}>{t('finance.fixed_monthly')}</Caption>
          )}
        </View>
      </View>
      {isSaving && plan.amount > 0 && <SavingsProgressBar ratio={0.6} />}
    </ThemedCard>
  );
}

export function PresupuestoScreen() {
  useTheme();
  const { monthKey, plannedVsActual, plans } = useFinanceDashboard();

  const [yr, mStr] = monthKey.split('-').map((part) => parseInt(part, 10));
  const monthLabel = formatMonthYear(new Date(yr, mStr - 1, 1));

  const categoryRows: PlanRow[] = plannedVsActual?.rows ?? [];

  const recurringPlans: PlanEntry[] = useMemo(
    () => (plans ?? []).filter((p: any) => p.kind === 'loan' || p.kind === 'saving' || p.isRecurring),
    [plans],
  );

  return (
    <Screen scrollable safeAreaEdges={['left', 'right', 'bottom']}>
      {/* Header */}
      <View style={styles.header}>
        <TitleXL style={styles.pageTitle}>{t('finance.planning')}</TitleXL>
        <Caption color="subtext" style={styles.pageSubtitle}>{t('finance.planning')} · {monthLabel}</Caption>
      </View>

      {/* Categories */}
      <View style={styles.sectionHeader}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.categories').toUpperCase()}</Micro>
        <Button label={`+ ${t('common.add')}`} variant="secondary" fullWidth={false} />
      </View>

      {categoryRows.length === 0 && (
        <Caption color="subtext" align="center" style={styles.emptyText}>
          {t('finance.no_budget_categories_month')}
        </Caption>
      )}

      {categoryRows.map((row) => (
        <CategoryBudgetRow key={`${row.monthKey}-${row.categoryId}`} row={row} />
      ))}

      {/* Recurring plans */}
      <View style={[styles.sectionHeader, { marginTop: 24 }]}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.recurring_plans').toUpperCase()}</Micro>
        <Button label={`+ ${t('common.add')}`} variant="secondary" fullWidth={false} />
      </View>

      {recurringPlans.length === 0 && (
        <Caption color="subtext" align="center" style={styles.emptyText}>{t('finance.no_recurring_plans')}</Caption>
      )}

      {recurringPlans.map((plan: PlanEntry) => (
        <RecurringRow key={plan.id} plan={plan} />
      ))}

      <View style={{ height: 24 }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
  },
  pageTitle: {},
  pageSubtitle: {
    marginTop: 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  sectionTitle: {
    letterSpacing: 1,
  },
  budgetRow: {
    marginHorizontal: 16,
    marginBottom: 10,
  },
  budgetRowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  budgetRowLeft: { flex: 1 },
  budgetRowRight: { alignItems: 'flex-end' },
  budgetName: {
    fontWeight: '700',
    marginBottom: 3,
  },
  budgetMeta: {},
  budgetActual: {
    fontWeight: '700',
  },
  budgetPlanned: {
    marginTop: 2,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  emptyText: {
    padding: 24,
  },
});
