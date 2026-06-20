import { t } from '@/i18n';
import { useResponsiveLayout } from '@/hooks';
import { Body, Button, Caption, EmptyState, Micro, ThemedCard } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useViewer } from '@/hooks/useViewer';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { LoanFormModal, RecurringFormModal } from '../forms';
import { SharedBadge } from './SharedBadge';
import { useFinancePlanningData, useRecurringForm } from '../../hooks';
import { useLoanForm } from '../../hooks/useLoanForm';
import { formatFinanceAmount } from '../../utils';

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
  dayOfWeek?: number;
  daysOfMonth?: number[];
  interval?: number;
  monthOfYear?: number;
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

function LoanProgressRow({
  loan,
  isShared,
  onEdit,
}: {
  loan: LoanRow;
  isShared: boolean;
  onEdit: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onEdit}>
      <ThemedCard style={styles.budgetRow}>
        <View style={styles.budgetRowTop}>
          <View style={styles.budgetRowLeft}>
            <View style={styles.budgetNameRow}>
              <Body style={styles.budgetName}>{loan.name}</Body>
              {isShared ? <SharedBadge compact /> : null}
            </View>
            <Caption color="subtext" style={styles.budgetMeta}>
              {t('finance.loan_monthly')} · {loan.interestRate}% · {loan.termMonths}m
            </Caption>
          </View>
          <View style={styles.budgetRowRight}>
            <Body
              numberOfLines={1}
              adjustsFontSizeToFit={true}
              style={[styles.budgetActual, { maxWidth: 120 }]}
            >
              {formatFinanceAmount(loan.remainingPrincipal)}
            </Body>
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

function getFrequencyLabel(recurring: RecurringRow): string {
  const freq = recurring.frequency;
  switch (freq) {
    case 'daily':
      return t('finance.frequency_daily');
    case 'weekly': {
      const dayNames = [
        t('finance.sunday'), t('finance.monday'), t('finance.tuesday'),
        t('finance.wednesday'), t('finance.thursday'), t('finance.friday'), t('finance.saturday'),
      ];
      return `${t('finance.frequency_weekly')} · ${dayNames[recurring.dayOfWeek ?? 1]}`;
    }
    case 'semiMonthly':
      return `${t('finance.frequency_semiMonthly')} · ${(recurring.daysOfMonth ?? [1, 15]).join(', ')}`;
    case 'monthly': {
      const dayLabel = recurring.dayOfMonth === 0 ? t('finance.last_day') : `${recurring.dayOfMonth}`;
      return `${t('finance.frequency_monthly')} · ${t('finance.day')} ${dayLabel}`;
    }
    case 'intervalMonths':
      return `${t('finance.every_n_months').replace('N', String(recurring.interval ?? 2))} · ${t('finance.day')} ${recurring.dayOfMonth}`;
    case 'yearly': {
      const monthNames = [
        '', t('finance.january'), t('finance.february'), t('finance.march'), t('finance.april'),
        t('finance.may'), t('finance.june'), t('finance.july'), t('finance.august'),
        t('finance.september'), t('finance.october'), t('finance.november'), t('finance.december'),
      ];
      return `${t('finance.frequency_yearly')} · ${monthNames[recurring.monthOfYear ?? 1]} ${recurring.dayOfMonth}`;
    }
    case 'intervalYears': {
      const monthNames = [
        '', t('finance.january'), t('finance.february'), t('finance.march'), t('finance.april'),
        t('finance.may'), t('finance.june'), t('finance.july'), t('finance.august'),
        t('finance.september'), t('finance.october'), t('finance.november'), t('finance.december'),
      ];
      return `${t('finance.every_n_years').replace('N', String(recurring.interval ?? 2))} · ${monthNames[recurring.monthOfYear ?? 1]} ${recurring.dayOfMonth}`;
    }
    default:
      return `${t('finance.frequency_monthly')} · ${t('finance.day')} ${recurring.dayOfMonth}`;
  }
}

function RecurringRowItem({
  recurring,
  isShared,
  onEdit,
}: {
  recurring: RecurringRow;
  isShared: boolean;
  onEdit: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onEdit}>
      <ThemedCard style={styles.budgetRow}>
        <View style={styles.budgetRowTop}>
          <View style={styles.budgetRowLeft}>
            <View style={styles.budgetNameRow}>
              <Body style={styles.budgetName}>{recurring.name}</Body>
              {isShared ? <SharedBadge compact /> : null}
            </View>
            <Caption color="subtext" style={styles.budgetMeta}>
              {getFrequencyLabel(recurring)}
            </Caption>
          </View>
          <View style={styles.budgetRowRight}>
            <Body
              numberOfLines={1}
              adjustsFontSizeToFit={true}
              style={[
                styles.budgetActual,
                {
                  maxWidth: 120,
                  color: recurring.kind === 'income' ? colors.success : colors.text,
                },
              ]}
            >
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

export function PlanificacionTabContent() {
  const { isLoading, loanRows, recurringRows, leafCategories, accounts } = useFinancePlanningData();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const router = useRouter();
  const { singleColumn } = useResponsiveLayout();
  const [showLoanModal, setShowLoanModal] = useState(false);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const loanForm = useLoanForm();
  const recurringForm = useRecurringForm();

  const openLoanModal = () => {
    loanForm.resetForm();
    setShowLoanModal(true);
  };

  const openRecurringModal = () => {
    recurringForm.resetForm();
    setShowRecurringModal(true);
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
      frequency: (recurring?.frequency as any) ?? 'monthly',
      dayOfWeek: recurring?.dayOfWeek,
      daysOfMonth: recurring?.daysOfMonth,
      interval: recurring?.interval,
      monthOfYear: recurring?.monthOfYear,
    });
    setShowLoanModal(true);
  };

  const openEditRecurringModal = (recurring: RecurringRow) => {
    recurringForm.loadForEditing({
      recurringId: recurring.recurringId as any,
      name: recurring.name,
      amount: recurring.amount,
      kind: recurring.kind as any,
      frequency: recurring.frequency as any,
      dayOfMonth: recurring.dayOfMonth,
      dayOfWeek: recurring.dayOfWeek,
      daysOfMonth: recurring.daysOfMonth,
      interval: recurring.interval,
      monthOfYear: recurring.monthOfYear,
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
      <View style={styles.loadingContainer}>
        <Body>{t('common.loading')}</Body>
      </View>
    );
  }

  return (
    <>
      <View style={[styles.sectionHeader, singleColumn && styles.sectionHeaderStacked, { marginTop: 16 }]}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.categories').toUpperCase()}</Micro>
        <Button label={t('finance.manage_categories')} variant="secondary" fullWidth={false} onPress={() => router.push('/finance/categorias')} />
      </View>

      <View style={[styles.sectionHeader, singleColumn && styles.sectionHeaderStacked, { marginTop: 24 }]}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.recurring').toUpperCase()}</Micro>
        <Button label={`+ ${t('finance.add_recurring')}`} variant="secondary" fullWidth={false} onPress={openRecurringModal} />
      </View>

      {recurringRows.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState title={t('finance.no_recurring')} actionLabel={t('finance.add_recurring')} onAction={openRecurringModal} />
        </View>
      )}

      {recurringRows.map((recurring: RecurringRow) => {
        const isShared = currentUserId !== null && recurring.userId !== currentUserId;
        return (
          <RecurringRowItem
            key={recurring.recurringId}
            recurring={recurring}
            isShared={isShared}
            onEdit={() => openEditRecurringModal(recurring)}
          />
        );
      })}

      <View style={[styles.sectionHeader, singleColumn && styles.sectionHeaderStacked, { marginTop: 24 }]}>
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
            {activeLoans.map((loan: LoanRow) => {
              const isShared = currentUserId !== null && loan.userId !== currentUserId;
              return (
                <LoanProgressRow
                  key={loan.loanId}
                  loan={loan}
                  isShared={isShared}
                  onEdit={() => openEditLoanModal(loan)}
                />
              );
            })}
            {archivedLoans.length > 0 && (
              <>
                <View style={[styles.sectionHeader, singleColumn && styles.sectionHeaderStacked, { marginTop: 24 }]}>
                  <Micro color="subtext" style={styles.sectionTitle}>{t('common.archived').toUpperCase()}</Micro>
                </View>
                {archivedLoans.map((loan: LoanRow) => {
                  const isShared = currentUserId !== null && loan.userId !== currentUserId;
                  return (
                    <View key={loan.loanId} style={{ opacity: 0.5 }}>
                      <LoanProgressRow
                        loan={loan}
                        isShared={isShared}
                        onEdit={() => openEditLoanModal(loan)}
                      />
                    </View>
                  );
                })}
              </>
            )}
          </>
        );
      })()}

      <View style={{ height: 24 }} />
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
        categories={leafCategories.map((category: any) => ({ id: category.id, name: category.name }))}
      />
    </>
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 10,
    rowGap: 8,
    columnGap: 8,
  },
  sectionHeaderStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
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
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    rowGap: 8,
    columnGap: 10,
    marginBottom: 12,
  },
  budgetRowLeft: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: '60%',
  },
  budgetRowRight: {
    alignItems: 'flex-end',
    marginLeft: 'auto',
  },
  budgetNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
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
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
  },
});
