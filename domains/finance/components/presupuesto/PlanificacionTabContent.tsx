import { t } from '@/i18n';
import { useResponsiveLayout } from '@/hooks';
import { Badge, Body, Button, Caption, Divider, EmptyState, Micro, ThemedCard } from '@/ui/components';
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
  const { singleColumn } = useResponsiveLayout();
  const typeLabel = loan.type === 'internal' ? t('finance.loan_type_internal') : t('finance.loan_type_external');
  const progressPercent = Math.round(Math.min(loan.progress, 1) * 100);
  return (
    <Pressable onPress={onEdit}>
      <ThemedCard style={styles.budgetRow}>
        <View style={styles.cardHeader}>
          <View style={styles.cardHeaderLeft}>
            <Body style={styles.cardTitle} numberOfLines={2}>{loan.name}</Body>
            {isShared ? <SharedBadge /> : null}
          </View>
          <View style={styles.cardBadgeWrap}>
            <Badge label={typeLabel} tone="neutral" />
          </View>
        </View>

        <View style={styles.metaGrid}>
          <View style={[styles.metaCell, singleColumn && styles.metaCellStacked]}>
            <Micro color="subtext" style={styles.metaLabel}>{t('finance.loan_cuota')}</Micro>
            <Body style={styles.metaValue}>
              {loan.recurringId ? t('finance.frequency_monthly') : '—'}
            </Body>
          </View>
          <View style={[styles.metaCell, singleColumn && styles.metaCellStacked]}>
            <Micro color="subtext" style={styles.metaLabel}>{t('finance.loan_interes')}</Micro>
            <Body style={styles.metaValue}>{loan.interestRate}%</Body>
          </View>
          <View style={[styles.metaCell, singleColumn && styles.metaCellStacked]}>
            <Micro color="subtext" style={styles.metaLabel}>{t('finance.loan_plazo')}</Micro>
            <Body style={styles.metaValue}>{loan.termMonths} {t('finance.months_short')}</Body>
          </View>
          <View style={[styles.metaCell, singleColumn && styles.metaCellStacked]}>
            <Micro color="subtext" style={styles.metaLabel}>{t('finance.paid')}</Micro>
            <Body style={styles.metaValue}>{formatFinanceAmount(loan.totalPaid)}</Body>
          </View>
        </View>

        <View style={styles.divider}>
          <Divider />
        </View>

        <View style={styles.principalRow}>
          <View style={styles.principalLabel}>
            <Caption color="subtext" numberOfLines={1}>{t('finance.loan_principal')}</Caption>
          </View>
          <Body
            style={styles.principalAmount}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
          >
            {formatFinanceAmount(loan.principal)}
          </Body>
        </View>
        <ProgressBar ratio={loan.progress} over={false} />
        <Caption color="subtext" style={styles.completedText}>
          {progressPercent}% {t('finance.loan_completed')}
        </Caption>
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
  const isIncome = recurring.kind === 'income';
  const kindLabel = isIncome ? t('finance.kind_income') : t('finance.kind_expense');
  return (
    <Pressable onPress={onEdit}>
      <ThemedCard style={styles.budgetRow}>
        <View style={styles.cardHeader}>
          <View style={styles.cardHeaderLeft}>
            <Body style={styles.cardTitle} numberOfLines={2}>{recurring.name}</Body>
            {isShared ? <SharedBadge /> : null}
          </View>
          <View style={styles.cardBadgeWrap}>
            <Badge label={kindLabel} tone="neutral" />
          </View>
        </View>
        <Caption color="subtext" style={styles.recurringMeta}>
          {getFrequencyLabel(recurring)}
        </Caption>
        <Body
          style={[
            styles.recurringAmount,
            { color: isIncome ? colors.success : colors.text },
          ]}
        >
          {isIncome ? '+' : '-'}{formatFinanceAmount(recurring.amount)}
        </Body>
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
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    rowGap: 6,
  },
  cardHeaderLeft: {
    flex: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 120,
  },
  cardBadgeWrap: {
    transform: [{ scale: 0.9 }],
  },
  cardTitle: {
    fontWeight: '700',
    fontSize: 17,
    flexShrink: 1,
  },
  recurringMeta: {
    marginTop: 6,
  },
  recurringAmount: {
    fontSize: 22,
    fontWeight: '700',
    marginTop: 8,
  },
  metaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 12,
    rowGap: 10,
  },
  metaCell: {
    width: '50%',
    minWidth: 0,
  },
  metaCellStacked: {
    width: '100%',
  },
  metaLabel: {
    letterSpacing: 0.4,
    fontSize: 10,
  },
  metaValue: {
    marginTop: 2,
    fontWeight: '600',
  },
  divider: {
    marginTop: 12,
  },
  principalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    rowGap: 4,
    marginTop: 10,
  },
  principalLabel: {
    flexShrink: 0,
  },
  principalAmount: {
    fontSize: 22,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'right',
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    marginTop: 8,
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  completedText: {
    alignSelf: 'flex-end',
    marginTop: 4,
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
