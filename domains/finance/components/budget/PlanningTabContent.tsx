import { t } from '@/i18n';
import { useResponsiveLayout } from '@/shared/hooks';
import { Body, Button, EmptyState, Micro } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useViewer } from '@/shared/hooks/useViewer';
import { useRouter } from 'expo-router';
import { Pencil } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { LoanFormModal, RecurringFormModal } from '../forms';
import { SharedBadge } from './SharedBadge';
import { useFinancePlanningData, useRecurringForm } from '../../hooks';
import { useLoanForm } from '../../hooks/useLoanForm';
import { formatFinanceAmount } from '../../utils';

type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

function clampDay(day: number, daysInMonth: number): number {
  return Math.max(1, Math.min(day, daysInMonth));
}

function nextOccurrenceForRecurring(recurring: RecurringRow): Date {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();

  const freq = recurring.frequency;

  if (freq === 'daily') {
    return new Date(year, month, today + 1);
  }

  if (freq === 'weekly') {
    const targetDay = recurring.dayOfWeek as DayOfWeek;
    const currentDay = now.getDay() as DayOfWeek;
    let daysUntil = (targetDay - currentDay + 7) % 7;
    if (daysUntil <= 0) daysUntil += 7;
    return new Date(year, month, today + daysUntil);
  }

  if (freq === 'semiMonthly') {
    const days = recurring.daysOfMonth ?? [1, 15];
    for (const d of days) {
      if (d > today) return new Date(year, month, d);
    }
    const nextMonthFirstDay = days[0] ?? 1;
    return new Date(year, month + 1, nextMonthFirstDay);
  }

  if (freq === 'monthly') {
    const day = recurring.dayOfMonth;
    if (day === 0) {
      const lastDay = new Date(year, month + 1, 0).getDate();
      if (today <= lastDay) return new Date(year, month, lastDay);
      return new Date(year, month + 1, lastDay);
    }
    if (day > today) return new Date(year, month, day);
    return new Date(year, month + 1, day);
  }

  if (freq === 'intervalMonths') {
    const interval = recurring.interval ?? 1;
    const day = recurring.dayOfMonth;
    let m = month;
    let y = year;
    while (true) {
      const daysInThisMonth = new Date(y, m + 1, 0).getDate();
      const targetDay = clampDay(day, daysInThisMonth);
      if (targetDay > today || (targetDay === today && m > month)) {
        return new Date(y, m, targetDay);
      }
      m += interval;
      while (m >= 12) { y++; m -= 12; }
    }
  }

  if (freq === 'yearly') {
    const targetMonth = (recurring.monthOfYear as number) - 1;
    const day = recurring.dayOfMonth;
    if (targetMonth > month) {
      return new Date(year, targetMonth, clampDay(day, new Date(year, targetMonth + 1, 0).getDate()));
    }
    if (targetMonth === month) {
      const d = clampDay(day, new Date(year, targetMonth + 1, 0).getDate());
      if (d > today) return new Date(year, targetMonth, d);
    }
    return new Date(year + 1, targetMonth, clampDay(day, new Date(year + 1, targetMonth + 1, 0).getDate()));
  }

  if (freq === 'intervalYears') {
    const interval = recurring.interval ?? 1;
    const targetMonth = (recurring.monthOfYear as number) - 1;
    const day = recurring.dayOfMonth;
    let y = year;
    while (true) {
      const targetYear = y;
      const daysInTargetMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
      const d = clampDay(day, daysInTargetMonth);
      if (targetYear > year || (targetYear === year && (targetMonth > month || (targetMonth === month && d >= today)))) {
        return new Date(targetYear, targetMonth, d);
      }
      y += interval;
    }
  }

  return new Date(year, month + 1, recurring.dayOfMonth || 1);
}

function nextOccurrenceForLoan(loan: LoanRow): Date {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();
  const paymentDay = loan.paymentDay;

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const day = clampDay(paymentDay, daysInMonth);

  if (day > today) return new Date(year, month, day);
  return new Date(year, month + 1, day);
}

type UnifiedItem = {
  type: 'recurring' | 'loan';
  nextOccurrence: Date;
  recurring?: RecurringRow;
  loan?: LoanRow;
  isShared: boolean;
};

function buildUnifiedList(
  recurringRows: RecurringRow[],
  loanRows: LoanRow[],
  currentUserId: string | null,
): UnifiedItem[] {
  const items: UnifiedItem[] = [];

  for (const recurring of recurringRows) {
    if (recurring.loanId) continue;
    const isShared = currentUserId !== null && recurring.userId !== currentUserId;
    items.push({
      type: 'recurring',
      nextOccurrence: nextOccurrenceForRecurring(recurring),
      recurring,
      isShared,
    });
  }

  for (const loan of loanRows) {
    const isShared = currentUserId !== null && loan.userId !== currentUserId;
    items.push({
      type: 'loan',
      nextOccurrence: nextOccurrenceForLoan(loan),
      loan,
      isShared,
    });
  }

  items.sort((a, b) => a.nextOccurrence.getTime() - b.nextOccurrence.getTime());
  return items;
}

type LoanRow = {
  loanId: string;
  userId: string;
  accountId: string;
  recurringId?: string;
  name: string;
  rateType: 'fixed' | 'variable' | 'mixed';
  initialRate: number;
  termMonths: number;
  startDate: string;
  paymentDay: number;
  firstInstallment: number;
  firstInstallmentDayKey: string;
  currentInstallment: number;
  totalPaid: number;
  remainingPrincipal: number;
  /**
   * The loan's original disbursed amount (v2 schema: set at
   * creation, never mutated by edits). The edit modal's
   * "Cantidad prestada" field is pre-filled from this — NOT
   * from `remainingPrincipal`, which would silently corrupt
   * the disbursement on save.
   */
  originalPrincipal: number;
  progress: number;
  // Resolved from the loan's recurring. Used to pre-select the
  // category in the edit modal.
  categoryId?: string;
  // Manual override of the prorated first installment. Pre-fills
  // the override field in the edit modal.
  firstInstallmentOverride?: number;
  nextReviewDate?: string;
  lastReviewedAt?: string;
  completedAt?: number;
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

function LoanProgressRow({
  loan,
  isShared,
  onEdit,
}: {
  loan: LoanRow;
  isShared: boolean;
  onEdit: () => void;
}) {
  const router = useRouter();
  const rateTypeLabel =
    loan.rateType === 'fixed'
      ? t('finance.loan_kind_fixed')
      : loan.rateType === 'variable'
        ? t('finance.loan_kind_variable')
        : t('finance.loan_kind_mixed');
  // The backend guarantees `progress` is in [0, 1] (zero original
  // principal yields 0, never NaN), so the percent formatter is safe.
  const progressPercent = Math.round(Math.min(loan.progress, 1) * 100);
  const meta = [
    { label: t('finance.loan_cuota').toUpperCase(), value: loan.recurringId ? formatFinanceAmount(loan.currentInstallment) : '—' },
    { label: t('finance.loan_interes').toUpperCase(), value: `${loan.initialRate}%` },
    { label: t('finance.loan_plazo').toUpperCase(), value: `${loan.termMonths} ${t('finance.months_short')}` },
    { label: t('finance.paid').toUpperCase(), value: formatFinanceAmount(loan.totalPaid) },
  ];

  return (
    <DataCard
      title={loan.name}
      shared={isShared}
      badge={{ label: rateTypeLabel, tone: 'neutral' }}
      meta={meta}
      amount={{ label: t('finance.loan_remaining_principal'), value: formatFinanceAmount(loan.remainingPrincipal) }}
      progress={{ ratio: loan.progress, color: undefined, overColor: undefined }}
      hint={`${progressPercent}% ${t('finance.loan_completed')}`}
      // Tap the card → open the detail screen (where the user can see
      // rate periods, amortization events, the interest-by-year chart,
      // and an explicit edit button). Edit is intentionally a
      // separate action so the card itself stays a navigation entry
      // point rather than a mutation launcher.
      onPress={() => router.push(`/finance/loans/${loan.loanId}`)}
      actions={[
        {
          icon: <Pencil size={18} />,
          tone: 'edit',
          onPress: onEdit,
          accessibilityLabel: t('finance.edit_loan'),
        },
      ]}
      accessibilityLabel={loan.name}
    />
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
  const isIncome = recurring.kind === 'income';
  const kindLabel = isIncome ? t('finance.kind_income') : t('finance.kind_expense');
  const frequencyLabel = getFrequencyLabel(recurring);
  const meta = [
    { label: t('finance.frequency').toUpperCase(), value: frequencyLabel },
    { label: t('finance.kind').toUpperCase(), value: kindLabel },
  ];

  return (
    <DataCard
      title={recurring.name}
      shared={isShared}
      meta={meta}
      amount={{
        label: t('finance.amount'),
        value: `${isIncome ? '+' : '-'}${formatFinanceAmount(recurring.amount)}`,
        valueColor: isIncome ? 'success' : 'text',
      }}
      onPress={onEdit}
      accessibilityLabel={recurring.name}
    />
  );
}

export function PlanningTabContent() {
  const { isLoading, loanRows, recurringRows, leafCategories, categoryTreeForSelector, accounts } = useFinancePlanningData();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const router = useRouter();
  const { singleColumn } = useResponsiveLayout();
  const [showLoanModal, setShowLoanModal] = useState(false);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  // Tracks the loan being edited in the modal (for the
  // `initialInstallment` prop on LoanFormModal — what the user
  // actually pays today, before the live preview kicks in).
  const [editingLoanInstallment, setEditingLoanInstallment] = useState<
    number | undefined
  >(undefined);
  const loanForm = useLoanForm();
  const recurringForm = useRecurringForm();

  const unifiedList = useMemo(
    () => buildUnifiedList(recurringRows, loanRows, currentUserId),
    [recurringRows, loanRows, currentUserId],
  );

  const openLoanModal = () => {
    loanForm.resetForm();
    setEditingLoanInstallment(undefined);
    setShowLoanModal(true);
  };

  const openRecurringModal = () => {
    recurringForm.resetForm();
    setShowRecurringModal(true);
  };

  const openEditLoanModal = (loan: LoanRow) => {
    // Edit fields use the v2 schema: rateType, initialRate,
    // paymentDay, mixedFixedMonths, etc. The list row (LoanListRow)
    // carries the v2 fields we need; we forward them to the form.
    // The category and the optional first-installment override are
    // resolved server-side (from the recurring + the loan doc) and
    // included on the list row so the form pre-selects them on
    // reopen without a second round-trip.
    //
    // The form's principal field is pre-filled from the loan's
    // ORIGINAL disbursement, not the current outstanding
    // (`remainingPrincipal`). Pre-filling with the outstanding
    // would silently corrupt the disbursement on save.
    loanForm.loadForEditing({
      loanId: loan.loanId as any,
      name: loan.name,
      originalPrincipal: loan.originalPrincipal,
      startDate: loan.startDate,
      termMonths: loan.termMonths,
      paymentDay: loan.paymentDay,
      rateType: loan.rateType,
      initialRate: loan.initialRate,
      ...(loan.nextReviewDate !== undefined ? { nextReviewDate: loan.nextReviewDate } : {}),
      accountId: loan.accountId as any,
      ...(loan.categoryId !== undefined ? { categoryId: loan.categoryId as any } : {}),
      ...(loan.firstInstallmentOverride !== undefined
        ? { firstInstallmentOverride: loan.firstInstallmentOverride }
        : {}),
      userId: loan.userId as any,
    });
    // Track the stored installment so the modal's live preview
    // can show "what you pay today" until the user actually
    // types in an engine-affecting field.
    setEditingLoanInstallment(loan.currentInstallment);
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

  const hasAnyItems = unifiedList.length > 0;

  return (
    <>
      <View style={[styles.sectionHeader, singleColumn && styles.sectionHeaderStacked, { marginTop: 16 }]}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.recurring').toUpperCase()}</Micro>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button label={t('finance.add_recurring_button')} variant="secondary" fullWidth={false} onPress={openRecurringModal} />
          <Button label={t('finance.add_loan_button')} variant="secondary" fullWidth={false} onPress={openLoanModal} />
        </View>
      </View>

      {!hasAnyItems && (
        <View style={styles.emptyContainer}>
          <EmptyState title={t('finance.no_recurring')} actionLabel={t('finance.add_recurring')} onAction={openRecurringModal} />
        </View>
      )}

      {unifiedList.map((item) => {
        if (item.type === 'recurring') {
          const recurring = item.recurring as RecurringRow;
          return (
            <RecurringRowItem
              key={recurring.recurringId}
              recurring={recurring}
              isShared={item.isShared}
              onEdit={() => openEditRecurringModal(recurring)}
            />
          );
        }
        const loan = item.loan as LoanRow;
        return (
          <LoanProgressRow
            key={loan.loanId}
            loan={loan}
            isShared={item.isShared}
            onEdit={() => openEditLoanModal(loan)}
          />
        );
      })}

      <View style={{ height: 24 }} />
      <RecurringFormModal
        visible={showRecurringModal}
        onClose={() => setShowRecurringModal(false)}
        form={recurringForm}
        accounts={accounts.map((acc) => ({ id: acc.id, name: acc.name, currentBalance: acc.currentBalance }))}
        categories={categoryTreeForSelector.map((category: any) => ({
          id: category.id,
          name: category.name,
          depth: category.depth,
          color: category.color,
        }))}
      />
      <LoanFormModal
        visible={showLoanModal}
        onClose={() => {
          setShowLoanModal(false);
          setEditingLoanInstallment(undefined);
        }}
        form={loanForm}
        accounts={accounts.map((acc) => ({ id: acc.id, name: acc.name, currentBalance: acc.currentBalance }))}
        categories={categoryTreeForSelector.map((category: any) => ({
          id: category.id,
          name: category.name,
          depth: category.depth,
          color: category.color,
        }))}
        // What the user actually pays today. Shown in the live
        // preview until the user types in an engine-affecting
        // field (which switches the preview to live-recompute).
        initialInstallment={editingLoanInstallment}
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
