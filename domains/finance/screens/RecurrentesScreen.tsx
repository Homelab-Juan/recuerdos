import { t } from '@/i18n';
import { useFontScale } from '@/shared/hooks';
import { useViewer } from '@/shared/hooks/useViewer';
import { Button, EmptyState, IconButton, ScreenSkeleton } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { SortableList } from '@/shared/ui/components/SortableList';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { ArrowDownWideNarrow, ArrowUpWideNarrow, ChevronDown, ChevronUp, GripVertical, Pencil, PiggyBank } from 'lucide-react-native';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { AmortizationFormModal, CategoriesStoresBar, LoanFormModal, RecurringFormModal, RecurringsScreenFab } from '../components';
import { useFinancePlanningData, useRecurringForm } from '../hooks';
import { useAmortizationForm } from '../hooks/useAmortizationForm';
import { useLoanForm } from '../hooks/useLoanForm';
import { usePersistedOrder } from '../hooks/usePersistedOrder';
import { formatFinanceAmount, nextOccurrenceForLoan, nextOccurrenceForRecurring } from '../utils';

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
      nextOccurrence: nextOccurrenceForLoan(loan.paymentDay),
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
  weekendRule?: "none" | "next" | "previous";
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
  weekendRule?: "none" | "next" | "previous";
  createdAt?: number;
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
  onAmortize,
  expanded,
  onToggleExpanded,
}: {
  loan: LoanRow;
  isShared: boolean;
  isDragging?: boolean;
  suppressPress?: boolean;
  onEdit: () => void;
  onAmortize: () => void;
  expanded: boolean;
  onToggleExpanded: () => void;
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
    { label: t('finance.loan_interes').toUpperCase(), value: `${loan.initialRate}%` },
    { label: t('finance.loan_plazo').toUpperCase(), value: `${loan.termMonths} ${t('finance.months_short')}` },
    { label: t('finance.paid').toUpperCase(), value: formatFinanceAmount(loan.totalPaid) },
    { label: t('finance.loan_remaining_principal').toUpperCase(), value: formatFinanceAmount(loan.remainingPrincipal) },
  ];

  React.useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  const trailingRef = React.useRef(false);

  return (
    <Animated.View style={animatedStyle}>
      <Pressable
        onPress={() => {
          if (suppressPress || trailingRef.current) {
            trailingRef.current = false;
            return;
          }
          router.push(`/finance/loans/${loan.loanId}`);
        }}
        disabled={suppressPress}
      >
        <DataCard
          density="compact"
          title={loan.name}
          subtitle={`${t('finance.frequency_monthly')} · ${t('finance.day')} ${loan.paymentDay}`}
          shared={isShared}
          badge={{ label: `${t('finance.loan_id')} · ${rateTypeLabel}`, tone: 'primary' }}
          headerValue={{
            value: loan.recurringId ? `-${formatFinanceAmount(loan.currentInstallment)}` : '—',
          }}
          leading={<GripVertical size={18} color={colors.subtext} />}
          meta={expanded ? meta : undefined}
          amount={expanded ? { label: t('finance.loan_remaining_principal'), value: formatFinanceAmount(loan.remainingPrincipal) } : undefined}
          progress={{ ratio: loan.progress, color: undefined, overColor: undefined }}
          hint={`${progressPercent}% ${t('finance.loan_completed')}${!expanded ? ` · ${t('finance.loan_remaining_principal')}: ${formatFinanceAmount(loan.remainingPrincipal)}` : ''}`}
          trailing={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <IconButton
                icon={expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                tone="neutral"
                onPress={() => {
                  trailingRef.current = true;
                  onToggleExpanded();
                }}
                accessibilityLabel={expanded ? t('finance.collapse_loan') : t('finance.expand_loan')}
                style={{ width: 34, height: 34 }}
              />
              <IconButton
                icon={<PiggyBank size={16} />}
                tone="edit"
                onPress={() => {
                  trailingRef.current = true;
                  onAmortize();
                }}
                accessibilityLabel={t('finance.loan_add_amortization')}
                style={{ width: 34, height: 34 }}
              />
              <IconButton
                icon={<Pencil size={16} />}
                tone="neutral"
                onPress={() => {
                  trailingRef.current = true;
                  onEdit();
                }}
                accessibilityLabel={t('finance.edit_loan')}
                style={{ width: 34, height: 34 }}
              />
            </View>
          }
          accessibilityLabel={loan.name}
        />
      </Pressable>
    </Animated.View>
  );
}

function getFrequencyLabel(recurring: RecurringRow): string {
  const freq = recurring.frequency;
  switch (freq) {
    case 'manual':
      return t('finance.frequency_manual');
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

  React.useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={animatedStyle}>
      <DataCard
        density="compact"
        title={recurring.name}
        subtitle={frequencyLabel}
        shared={isShared}
        badge={{
          label: kindLabel,
          tone: isIncome ? 'success' : 'neutral',
        }}
        headerValue={{
          value: `${isIncome ? '+' : '-'}${formatFinanceAmount(recurring.amount)}`,
          valueColor: isIncome ? 'success' : undefined,
        }}
        leading={<GripVertical size={18} color={colors.subtext} />}
        actions={[
          {
            icon: <Pencil size={16} />,
            tone: 'edit',
            onPress: () => {
              if (suppressPress) return;
              onEdit();
            },
            accessibilityLabel: t('finance.edit_recurring'),
          },
        ]}
        actionsDirection="row"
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
const PLANNING_ITEM_HEIGHT = 88;

export function RecurrentesScreen() {
  const { isLoading, loanRows, recurringRows, categoryTreeForSelector, accounts } = useFinancePlanningData();
  const fontScale = useFontScale();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showLoanModal, setShowLoanModal] = useState(false);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const [editingLoanInstallment, setEditingLoanInstallment] = useState<number | undefined>(undefined);
  const [amortizingLoan, setAmortizingLoan] = useState<LoanRow | null>(null);
  const [filter, setFilter] = useState<'all' | 'recurring' | 'loan'>('all');
  const [expandedLoans, setExpandedLoans] = useState<Record<string, boolean>>({});
  const loanForm = useLoanForm();
  const amortizationForm = useAmortizationForm(
    amortizingLoan?.loanId as any,
    amortizingLoan?.accountId as any,
  );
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
      ...(loan.weekendRule !== undefined ? { weekendRule: loan.weekendRule } : {}),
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
      weekendRule: recurring.weekendRule,
      createdAt: recurring.createdAt,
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
    return <ScreenSkeleton rows={5} />;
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
              itemHeight={(item) => Math.round((item.type === 'loan'
                ? (expandedLoans[item.loan!.loanId] ? 280 : 125)
                : PLANNING_ITEM_HEIGHT) * fontScale)}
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
                      expanded={expandedLoans[loan.loanId] ?? false}
                      onToggleExpanded={() => setExpandedLoans((current) => ({
                        ...current,
                        [loan.loanId]: !(current[loan.loanId] ?? false),
                      }))}
                      onEdit={() => openEditLoanModal(loan)}
                      onAmortize={() => setAmortizingLoan(loan)}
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
          <AmortizationFormModal
            visible={amortizingLoan !== null}
            onClose={() => setAmortizingLoan(null)}
            form={amortizationForm}
            remainingPrincipal={amortizingLoan?.remainingPrincipal ?? 0}
            accounts={accounts.map((a) => ({ id: String(a.id), name: a.name, currentBalance: a.currentBalance }))}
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
