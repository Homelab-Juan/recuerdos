import { t } from '@/i18n';
import { Body, Button, Caption, EmptyState, Micro, ThemedCard } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useViewer } from '@/hooks/useViewer';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { CategoryFormModal, LoanFormModal, RecurringFormModal, ShareCategoryModal } from '../components/forms';
import { CategoryList } from '../components/CategoryList';
import type { CategoryListRow } from '../components/CategoryList';
import { useCategoryForm, useFinancePlanningData, useLoanForm, useRecurringForm } from '../hooks';
import { formatFinanceAmount } from '../utils';
import type { Id } from '@/lib/convex/queries';
import type { FinanceCategoryType } from '../types/finance.types';

type LoanRow = {
  loanId: string;
  userId: string;
  accountId: string;
  recurringId?: string;
  name: string;
  principal: number;
  interestRate: number;
  termMonths: number;
  startDate: string;
  type: string;
  totalPaid: number;
  remainingPrincipal: number;
  progress: number;
  isDeleted?: boolean;
};

type RecurringRow = {
  recurringId: string;
  userId: string;
  name: string;
  amount: number;
  kind: string;
  frequency: string;
  dayOfMonth: number;
  hour: number;
  accountId: string;
  categoryId: string;
  loanId?: string;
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

function LoanProgressRow({ loan, onEdit }: { loan: LoanRow; onEdit: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onEdit}>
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
    </Pressable>
  );
}

function RecurringRowItem({ recurring, onEdit }: { recurring: RecurringRow; onEdit: () => void }) {
  const { colors } = useTheme();
  const dayLabel = recurring.dayOfMonth === 0 ? t('finance.last_day') : `${recurring.dayOfMonth}`;
  return (
    <Pressable onPress={onEdit}>
      <ThemedCard style={styles.budgetRow}>
        <View style={styles.budgetRowTop}>
          <View style={styles.budgetRowLeft}>
            <Body style={styles.budgetName}>{recurring.name}</Body>
            <Caption color="subtext" style={styles.budgetMeta}>
              {t('finance.monthly')} · {t('finance.day')} {dayLabel}
            </Caption>
          </View>
          <View style={styles.budgetRowRight}>
            <Body style={[styles.budgetActual, { color: recurring.kind === 'income' ? colors.success : colors.text }]}>
              {recurring.kind === 'income' ? '+' : '-'}{formatFinanceAmount(recurring.amount)}
            </Body>
            <Caption color="subtext" style={styles.budgetPlanned}>
              {recurring.kind === 'income' ? t('finance.kind_income') : t('finance.kind_expense')}
            </Caption>
          </View>
        </View>
      </ThemedCard>
    </Pressable>
  );
}

export function PlanificacionScreen() {
  const { isLoading, loanRows, recurringRows, leafCategories, accounts, categories } = useFinancePlanningData();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showLoanModal, setShowLoanModal] = useState(false);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [shareCategoryTarget, setShareCategoryTarget] = useState<CategoryListRow | null>(null);
  const loanForm = useLoanForm();
  const recurringForm = useRecurringForm();
  const categoryForm = useCategoryForm();

  const categoryRows: CategoryListRow[] = (categories ?? []).map((cat: any) => ({
    id: cat.id,
    name: cat.name,
    type: cat.type as FinanceCategoryType,
    parentId: cat.parentId,
    color: cat.color,
    icon: cat.icon,
    isLeaf: cat.isLeaf,
    userId: cat.userId,
    monthlyBudget: cat.monthlyBudget,
  }));

  const openLoanModal = () => {
    loanForm.resetForm();
    setShowLoanModal(true);
  };

  const openRecurringModal = () => {
    recurringForm.resetForm();
    setShowRecurringModal(true);
  };

  const openCategoryModal = () => {
    categoryForm.resetForm();
    setShowCategoryModal(true);
  };

  const openEditCategoryModal = (category: CategoryListRow) => {
    categoryForm.loadForEditing({
      categoryId: category.id as any,
      name: category.name,
      type: category.type as any,
      parentId: category.parentId as any,
      color: category.color,
      icon: category.icon,
      monthlyBudget: category.monthlyBudget,
      userId: category.userId as any,
    });
    setShowCategoryModal(true);
  };

  const openEditSubcategoryModal = (categoryId: Id<'finance_categories'>) => {
    const cat = categoryRows.find((c) => c.id === categoryId);
    if (cat) {
      openEditCategoryModal(cat);
    }
  };

  const openAddSubcategoryModal = () => {
    categoryForm.resetForm();
    if (categoryForm.isEditing) {
      categoryForm.setParentId(categoryForm.editingCategoryId as any);
    }
    setShowCategoryModal(true);
  };

  const openShareCategoryModal = (category: CategoryListRow) => {
    setShareCategoryTarget(category);
  };

  const openEditLoanModal = (loan: LoanRow) => {
    const recurring = loan.recurringId
      ? recurringRows.find((r: RecurringRow) => r.recurringId === loan.recurringId)
      : undefined;
    loanForm.loadForEditing({
      loanId: loan.loanId as any,
      name: loan.name,
      principal: loan.principal,
      interestRate: loan.interestRate,
      termMonths: loan.termMonths,
      startDate: loan.startDate,
      type: loan.type as any,
      accountId: loan.accountId as any,
      userId: loan.userId as any,
      recurringId: loan.recurringId as any,
      dayOfMonth: recurring?.dayOfMonth,
      categoryId: (recurring?.categoryId ?? undefined) as any,
    });
    setShowLoanModal(true);
  };

  const openEditRecurringModal = (recurring: RecurringRow) => {
    recurringForm.loadForEditing({
      recurringId: recurring.recurringId as any,
      name: recurring.name,
      amount: recurring.amount,
      kind: recurring.kind as any,
      dayOfMonth: recurring.dayOfMonth,
      hour: recurring.hour,
      accountId: recurring.accountId as any,
      categoryId: recurring.categoryId as any,
      userId: recurring.userId as any,
      loanId: (recurring as any).loanId,
    });
    setShowRecurringModal(true);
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
        <CategoryList
          categories={categoryRows}
          currentUserId={currentUserId}
          onEdit={openEditCategoryModal}
          onShare={openShareCategoryModal}
          onAddCategory={openCategoryModal}
        />

        <View style={[styles.sectionHeader, { marginTop: 24 }]}>
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.recurring').toUpperCase()}</Micro>
          <Button label={`+ ${t('finance.add_recurring')}`} variant="secondary" fullWidth={false} onPress={openRecurringModal} />
        </View>

        {recurringRows.length === 0 && (
          <View style={styles.emptyContainer}>
            <EmptyState title={t('finance.no_recurring')} actionLabel={t('finance.add_recurring')} onAction={openRecurringModal} />
          </View>
        )}

        {recurringRows.map((recurring: RecurringRow) => (
          <RecurringRowItem key={recurring.recurringId} recurring={recurring} onEdit={() => openEditRecurringModal(recurring)} />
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

        {(() => {
          const activeLoans = loanRows.filter((l: LoanRow) => !l.isDeleted);
          const archivedLoans = loanRows.filter((l: LoanRow) => l.isDeleted);
          return (
            <>
              {activeLoans.map((loan: LoanRow) => (
                <LoanProgressRow key={loan.loanId} loan={loan} onEdit={() => openEditLoanModal(loan)} />
              ))}
              {archivedLoans.length > 0 && (
                <>
                  <View style={[styles.sectionHeader, { marginTop: 24 }]}>
                    <Micro color="subtext" style={styles.sectionTitle}>{t('common.archived').toUpperCase()}</Micro>
                  </View>
                  {archivedLoans.map((loan: LoanRow) => (
                    <View key={loan.loanId} style={{ opacity: 0.5 }}>
                      <LoanProgressRow loan={loan} onEdit={() => openEditLoanModal(loan)} />
                    </View>
                  ))}
                </>
              )}
            </>
          );
        })()}

        <View style={{ height: 24 }} />
      </Screen>

      <CategoryFormModal
        visible={showCategoryModal}
        onClose={() => setShowCategoryModal(false)}
        form={categoryForm}
        parentOptions={categoryRows.map((category) => ({
          id: category.id as any,
          name: category.name,
          type: category.type,
          parentId: category.parentId as any,
        }))}
        onEditSubcategory={openEditSubcategoryModal}
        onAddSubcategory={openAddSubcategoryModal}
      />
      <RecurringFormModal
        visible={showRecurringModal}
        onClose={() => setShowRecurringModal(false)}
        form={recurringForm}
        accounts={accounts.map((acc) => ({ id: acc.id, name: acc.name }))}
        categories={leafCategories.map((category: any) => ({ id: category.id, name: category.name }))}
      />
      <LoanFormModal
        visible={showLoanModal}
        onClose={() => setShowLoanModal(false)}
        form={loanForm}
        accounts={accounts.map((acc) => ({ id: acc.id, name: acc.name }))}
        categories={leafCategories.filter((cat: any) => cat.type === 'expense').map((category: any) => ({ id: category.id, name: category.name }))}
      />
      <ShareCategoryModal
        visible={shareCategoryTarget !== null}
        onClose={() => setShareCategoryTarget(null)}
        category={shareCategoryTarget ? { id: shareCategoryTarget.id as any, name: shareCategoryTarget.name } : null}
      />
    </>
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
});
