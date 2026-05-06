import { t } from '@/i18n';
import { Body, Button, Caption, EmptyState, Micro, ThemedCard } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { LoanFormModal, PlanFormModal } from '../components/forms';
import { useFinancePlanningData, useLoanForm, usePlanForm } from '../hooks';
import { formatFinanceAmount } from '../utils';

type BudgetRow = {
  monthKey: string;
  categoryId: string;
  categoryName: string;
  planned: number;
  actual: number;
  delta: number;
};

type LoanRow = {
  loanId: string;
  name: string;
  principal: number;
  interestRate: number;
  termMonths: number;
  startDate: string;
  type: string;
  totalPaid: number;
  remainingPrincipal: number;
  progress: number;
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

function CategoryBudgetRow({ row }: { row: BudgetRow }) {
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

function LoanProgressRow({ loan }: { loan: LoanRow }) {
  const { colors } = useTheme();
  return (
    <ThemedCard style={styles.budgetRow}>
      <View style={styles.budgetRowTop}>
        <View style={styles.budgetRowLeft}>
          <Body style={styles.budgetName}>{loan.name}</Body>
          <Caption color="subtext" style={styles.budgetMeta}>
            {t('finance.loan_monthly')} · {loan.interestRate}% · {loan.termMonths}m
          </Caption>
        </View>
        <View style={styles.budgetRowRight}>
          <Body style={styles.budgetActual}>{formatFinanceAmount(loan.remainingPrincipal)}</Body>
          <Caption color="subtext" style={styles.budgetPlanned}>
            {t('finance.loan_singular')}
          </Caption>
        </View>
      </View>
      <View style={styles.loanMetaRow}>
        <Caption color="subtext">{formatFinanceAmount(loan.totalPaid)} {t('finance.paid')}</Caption>
        <Caption color="subtext" style={{ color: colors.subtext }}>
          {loan.type === 'internal' ? t('finance.loan_type_internal') : t('finance.loan_type_external')}
        </Caption>
      </View>
      <ProgressBar ratio={loan.progress} over={false} />
    </ThemedCard>
  );
}

export function PlanificacionScreen() {
  const { isLoading, budgetRows, loanRows, leafCategories } = useFinancePlanningData();
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [showLoanModal, setShowLoanModal] = useState(false);
  const planForm = usePlanForm();
  const loanForm = useLoanForm();

  const openPlanModal = () => {
    planForm.resetForm();
    setShowPlanModal(true);
  };

  const openLoanModal = () => {
    loanForm.resetForm();
    setShowLoanModal(true);
  };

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
    <>
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={styles.topBlock}>
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.planning').toUpperCase()}</Micro>
          <Body style={styles.subtitle}>{t('finance.planning_subtitle')}</Body>
        </View>

        <View style={styles.sectionHeader}>
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.categories').toUpperCase()}</Micro>
          <Button label={`+ ${t('finance.add_plan')}`} variant="secondary" fullWidth={false} onPress={openPlanModal} />
        </View>

        {budgetRows.length === 0 && (
          <View style={styles.emptyContainer}>
            <EmptyState title={t('finance.no_budget_categories_month')} actionLabel={t('finance.add_plan')} onAction={openPlanModal} />
          </View>
        )}

        {budgetRows.map((row: BudgetRow) => (
          <CategoryBudgetRow key={`${row.monthKey}-${row.categoryId}`} row={row} />
        ))}

        <View style={[styles.sectionHeader, { marginTop: 24 }]}>
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.loans').toUpperCase()}</Micro>
          <Button label={`+ ${t('finance.add_loan')}`} variant="secondary" fullWidth={false} onPress={openLoanModal} />
        </View>

        {loanRows.length === 0 && (
          <View style={styles.emptyContainer}>
            <EmptyState title={t('finance.no_loans')} actionLabel={t('finance.add_loan')} onAction={openLoanModal} />
          </View>
        )}

        {loanRows.map((loan: LoanRow) => (
          <LoanProgressRow key={loan.loanId} loan={loan} />
        ))}

        <View style={{ height: 24 }} />
      </Screen>

      <PlanFormModal
        visible={showPlanModal}
        onClose={() => setShowPlanModal(false)}
        form={planForm}
        categories={leafCategories.map((category) => ({ id: category.id, name: category.name }))}
      />
      <LoanFormModal visible={showLoanModal} onClose={() => setShowLoanModal(false)} form={loanForm} />
    </>
  );
}

const styles = StyleSheet.create({
  topBlock: {
    paddingHorizontal: 20,
    marginBottom: 16,
    gap: 4,
  },
  subtitle: {
    maxWidth: 340,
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
  loanMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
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
