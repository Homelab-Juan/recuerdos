import { t } from '@/i18n';
import { useFontScale } from '@/shared/hooks';
import { useViewer } from '@/shared/hooks/useViewer';
import { Body, Button, EmptyState, IconButton } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { SortableList } from '@/shared/ui/components/SortableList';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { ArrowDownWideNarrow, ArrowUpWideNarrow, GripVertical, Pencil } from 'lucide-react-native';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { CategoriesStoresBar, LoanFormModal, RecurringFormModal, RecurringsScreenFab } from '../components';
import { useFinancePlanningData, useRecurringForm } from '../hooks';
import { useLoanForm } from '../hooks/useLoanForm';
import { usePersistedOrder } from '../hooks/usePersistedOrder';
import { formatFinanceAmount } from '../utils';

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
  originalPrincipal: number;
  progress: number;
  categoryId?: string;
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
  isDragging,
  suppressPress,
  onEdit,
}: {
  loan: LoanRow;
  isShared: boolean;
  isDragging?: boolean;
  suppressPress?: boolean;
  onEdit: () => void;
}) {
  const { colors } = useTheme();
  const router = useRouter();
  const scale = useSharedValue(1);
  const rateTypeLabel =
    loan.rateType === 'fixed'
      ? t('finance.loan_kind_fixed')
      : loan.rateType === 'variable'
        ? t('finance.loan_kind_variable')
        : t('finance.loan_kind_mixed');
  const progressPercent = Math.round(Math.min(loan.progress, 1) * 100);
  const meta = [
    { label: t('finance.loan_cuota').toUpperCase(), value: loan.recurringId ? formatFinanceAmount(loan.currentInstallment) : '—' },
    { label: t('finance.loan_interes').toUpperCase(), value: `${loan.initialRate}%` },
    { label: t('finance.loan_plazo').toUpperCase(), value: `${loan.termMonths} ${t('finance.months_short')}` },
    { label: t('finance.paid').toUpperCase(), value: formatFinanceAmount(loan.totalPaid) },
  ];

  React.useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={animatedStyle}>
      <DataCard
        title={loan.name}
        shared={isShared}
        badge={{ label: rateTypeLabel, tone: 'neutral' }}
        meta={meta}
        amount={{ label: t('finance.loan_remaining_principal'), value: formatFinanceAmount(loan.remainingPrincipal) }}
        progress={{ ratio: loan.progress, color: undefined, overColor: undefined }}
        hint={`${progressPercent}% ${t('finance.loan_completed')}`}
        leading={<GripVertical size={18} color={colors.subtext} />}
        onPress={() => {
          if (suppressPress) return;
          router.push(`/finance/loans/${loan.loanId}`);
        }}
        actions={[
          {
            icon: <Pencil size={18} />,
            tone: 'edit',
            onPress: () => {
              if (suppressPress) return;
              onEdit();
            },
            accessibilityLabel: t('finance.edit_loan'),
          },
        ]}
        accessibilityLabel={loan.name}
      />
    </Animated.View>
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
  isDragging,
  suppressPress,
  onEdit,
}: {
  recurring: RecurringRow;
  isShared: boolean;
  isDragging?: boolean;
  suppressPress?: boolean;
  onEdit: () => void;
}) {
  const { colors } = useTheme();
  const scale = useSharedValue(1);
  const isIncome = recurring.kind === 'income';
  const kindLabel = isIncome ? t('finance.kind_income') : t('finance.kind_expense');
  const frequencyLabel = getFrequencyLabel(recurring);
  const meta = [
    { label: t('finance.frequency').toUpperCase(), value: frequencyLabel },
    { label: t('finance.kind').toUpperCase(), value: kindLabel },
  ];

  React.useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={animatedStyle}>
      <DataCard
        title={recurring.name}
        shared={isShared}
        meta={meta}
        leading={<GripVertical size={18} color={colors.subtext} />}
        amount={{
          label: t('finance.amount'),
          value: `${isIncome ? '+' : '-'}${formatFinanceAmount(recurring.amount)}`,
          valueColor: isIncome ? 'success' : 'text',
        }}
        onPress={() => {
          if (suppressPress) return;
          onEdit();
        }}
        accessibilityLabel={recurring.name}
      />
    </Animated.View>
  );
}

const PLANNING_ORDER_KEY = 'finance:planning-order:v1';
const PLANNING_ITEM_HEIGHT = 190;

export function RecurrentesScreen() {
  const { isLoading, loanRows, recurringRows, leafCategories, categoryTreeForSelector, accounts } = useFinancePlanningData();
  const fontScale = useFontScale();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const router = useRouter();
  const [showLoanModal, setShowLoanModal] = useState(false);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const [editingLoanInstallment, setEditingLoanInstallment] = useState<number | undefined>(undefined);
  const [filter, setFilter] = useState<'all' | 'recurring' | 'loan'>('all');
  const loanForm = useLoanForm();
  const recurringForm = useRecurringForm();
  const dragGuardRef = useRef(false);

  const baseList = useMemo(
    () => buildUnifiedList(recurringRows, loanRows, currentUserId),
    [recurringRows, loanRows, currentUserId],
  );

  const { sorted: sortedList, setOrder: setPlanningOrder } = usePersistedOrder(
    PLANNING_ORDER_KEY,
    baseList,
    (item) => (item.type === 'loan' ? `loan:${item.loan!.loanId}` : `recurring:${item.recurring!.recurringId}`),
  );

  const filteredList = useMemo(
    () => (filter === 'all' ? sortedList : sortedList.filter((item) => item.type === filter)),
    [sortedList, filter],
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

  const handleReorder = useCallback(
    (orderedKeys: string[]) => {
      dragGuardRef.current = true;
      setTimeout(() => { dragGuardRef.current = false; }, 300);
      setPlanningOrder(orderedKeys);
    },
    [setPlanningOrder],
  );

  const sortPlanning = useCallback(
    (direction: 'high' | 'low') => {
      const sorted = [...baseList].sort((a, b) => {
        const aVal = a.type === 'loan' ? (a.loan?.currentInstallment ?? 0) : (a.recurring?.amount ?? 0);
        const bVal = b.type === 'loan' ? (b.loan?.currentInstallment ?? 0) : (b.recurring?.amount ?? 0);
        return direction === 'high' ? bVal - aVal : aVal - bVal;
      });
      setPlanningOrder(
        sorted.map((item) =>
          item.type === 'loan' ? `loan:${item.loan!.loanId}` : `recurring:${item.recurring!.recurringId}`,
        ),
      );
    },
    [baseList, setPlanningOrder],
  );

  if (isLoading) {
    return (
      <Screen scrollable safeAreaEdges={['left', 'right']}>
        <View style={styles.loadingContainer}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  const hasAnyItems = filteredList.length > 0;

  return (
    <Screen scrollable={false} padded={false} safeAreaEdges={['left', 'right']}>
      <View style={{ flex: 1, position: 'relative' }}>
        <View style={{ paddingHorizontal: 16 }}>
          <CategoriesStoresBar />
        </View>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 100, paddingTop: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ paddingHorizontal: 4, marginBottom: 10, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              <Button
                label={t('finance.filter_all')}
                variant={filter === 'all' ? 'primary' : 'secondary'}
                fullWidth={false}
                onPress={() => setFilter('all')}
              />
              <Button
                label={t('finance.filter_recurring')}
                variant={filter === 'recurring' ? 'primary' : 'secondary'}
                fullWidth={false}
                onPress={() => setFilter('recurring')}
              />
              <Button
                label={t('finance.filter_loans')}
                variant={filter === 'loan' ? 'primary' : 'secondary'}
                fullWidth={false}
                onPress={() => setFilter('loan')}
              />
            </View>
            <View style={{ flex: 1 }} />
            <IconButton
              icon={<ArrowDownWideNarrow size={14} />}
              tone="neutral"
              onPress={() => sortPlanning('high')}
              accessibilityLabel={t('finance.sort_amount_high')}
            />
            <IconButton
              icon={<ArrowUpWideNarrow size={14} />}
              tone="neutral"
              onPress={() => sortPlanning('low')}
              accessibilityLabel={t('finance.sort_amount_low')}
            />
          </View>

          {!hasAnyItems && (
            <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
              <EmptyState
                title={filter === 'loan' ? t('finance.no_loans') : t('finance.no_recurring')}
                actionLabel={t('finance.add_recurring')}
                onAction={openRecurringModal}
              />
            </View>
          )}

          {filteredList.length > 0 && (
            <SortableList
              data={filteredList}
              itemHeight={Math.round(PLANNING_ITEM_HEIGHT * fontScale)}
              keyExtractor={(item) =>
                item.type === 'loan' ? `loan:${item.loan!.loanId}` : `recurring:${item.recurring!.recurringId}`
              }
              onReorder={handleReorder}
              renderItem={(item, isDragging, _index, _count) => {
                const suppressPress = dragGuardRef.current;
                if (item.type === 'recurring') {
                  const recurring = item.recurring as RecurringRow;
                  return (
                    <View style={{ paddingVertical: 6 }}>
                      <RecurringRowItem
                        recurring={recurring}
                        isShared={item.isShared}
                        isDragging={isDragging}
                        suppressPress={suppressPress}
                        onEdit={() => openEditRecurringModal(recurring)}
                      />
                    </View>
                  );
                }
                const loan = item.loan as LoanRow;
                return (
                  <View style={{ paddingVertical: 6 }}>
                    <LoanProgressRow
                      loan={loan}
                      isShared={item.isShared}
                      isDragging={isDragging}
                      suppressPress={suppressPress}
                      onEdit={() => openEditLoanModal(loan)}
                    />
                  </View>
                );
              }}
            />
          )}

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
            initialInstallment={editingLoanInstallment}
          />
        </ScrollView>

        <RecurringsScreenFab
          onAddRecurring={openRecurringModal}
          onAddLoan={openLoanModal}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
  },
});
