import { t } from '@/i18n';
import { Body, Button, Caption, EmptyState, Micro, ThemedCard } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { StyleSheet, View } from 'react-native';
import { useFinancePlanningData } from '../hooks';
import { formatFinanceAmount } from '../utils';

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
  isRecurring?: boolean;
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
  useTheme();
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
          <Body style={styles.budgetActual}>{formatFinanceAmount(row.actual)}</Body>
          <Caption color="subtext" style={styles.budgetPlanned}>
            de {formatFinanceAmount(row.planned)}
          </Caption>
        </View>
      </View>
      <ProgressBar ratio={ratio} over={over} />
    </ThemedCard>
  );
}

function RecurringRow({ plan }: { plan: PlanEntry }) {
  useTheme();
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
          <Body style={styles.budgetActual}>{formatFinanceAmount(plan.amount ?? 0)}</Body>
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
  const { isLoading, categoryRows, recurringPlans } = useFinancePlanningData();

  if (isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <View style={styles.sectionHeader}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.categories').toUpperCase()}</Micro>
        <Button label={`+ ${t('common.add')}`} variant="secondary" fullWidth={false} />
      </View>

      {categoryRows.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState
            title={t('finance.no_budget_categories_month')}
            actionLabel={t('finance.add_budget')}
          />
        </View>
      )}

      {categoryRows.map((row) => (
        <CategoryBudgetRow key={`${row.monthKey}-${row.categoryId}`} row={row} />
      ))}

      <View style={[styles.sectionHeader, { marginTop: 24 }]}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.recurring_plans').toUpperCase()}</Micro>
        <Button label={`+ ${t('common.add')}`} variant="secondary" fullWidth={false} />
      </View>

      {recurringPlans.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState
            title={t('finance.no_recurring_plans')}
            actionLabel={t('finance.add_plan')}
          />
        </View>
      )}

      {recurringPlans.map((plan: PlanEntry) => (
        <RecurringRow key={plan.id} plan={plan} />
      ))}

      <View style={{ height: 24 }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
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
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  loadingCard: {
    marginHorizontal: 16,
    marginTop: 16,
    minHeight: 150,
  },
  loadingContent: {
    alignItems: 'center',
    gap: 12,
    padding: 24,
  },
});
