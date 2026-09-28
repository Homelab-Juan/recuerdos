import { t } from '@/i18n';
import { useFontScale, useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { useViewer } from '@/lib/auth';
import { Badge, Body, Button, Caption, EmptyState, IconButton, ScreenSkeleton, TitleM } from '@/shared/ui/components';
import { SortableList } from '@/shared/ui/components/SortableList';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { shadow } from '@/shared/ui/theme/shadow';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { useRouter } from 'expo-router';
import {
  ArrowDownLeft,
  ArrowDownWideNarrow,
  ArrowRight,
  ArrowUpRight,
  ArrowUpWideNarrow,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Landmark,
  Pencil,
  PiggyBank,
  Users,
} from 'lucide-react-native';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import {
  AmortizationFormModal,
  CategoriesStoresBar,
  LoanFormModal,
  RecurringFormModal,
  RecurringsScreenFab,
} from '../components';
import { useFinancePlanningData, useRecurringForm, useRecurringsView, useWealthOverview, useTransactions, type RecurringYearGrid } from '../hooks';
import { useAmortizationForm } from '../hooks/useAmortizationForm';
import { useLoanForm } from '../hooks/useLoanForm';
import { usePersistedOrder } from '../hooks/usePersistedOrder';
import { drawdownOfferFor, formatFinanceAmount, formatFinanceSignedAmount, nextOccurrenceForLoan, nextOccurrenceForRecurring } from '../utils';
import { useAnnualProvisioning } from '../hooks/useAnnualProvisioning';
import { AnnualProvisioningCard } from '../components/AnnualProvisioningCard';
import { groupRecurringItems, normalizeRecurringToMonthly } from '../utils/recurringGroups';

type UnifiedItem = {
  type: 'recurring' | 'loan';
  nextOccurrence: Date;
  recurring?: RecurringRow;
  loan?: LoanRow;
  isShared: boolean;
};

function planningItemKey(item: UnifiedItem): string {
  return item.type === 'loan' ? `loan:${item.loan!.loanId}` : `recurring:${item.recurring!.recurringId}`;
}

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
  weekendRule?: 'none' | 'next' | 'previous';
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
  weekendRule?: 'none' | 'next' | 'previous';
  createdAt?: number;
  hour: number;
  accountId: string;
  categoryId: string;
  loanId?: string;
};

function getFrequencyLabel(recurring: RecurringRow): string {
  const freq = recurring.frequency;
  switch (freq) {
    case 'manual':
      return t('finance.frequency_manual');
    case 'daily':
      return t('finance.frequency_daily');
    case 'weekly': {
      const dayNames = [
        t('finance.sunday'),
        t('finance.monday'),
        t('finance.tuesday'),
        t('finance.wednesday'),
        t('finance.thursday'),
        t('finance.friday'),
        t('finance.saturday'),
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
        '',
        t('finance.january'),
        t('finance.february'),
        t('finance.march'),
        t('finance.april'),
        t('finance.may'),
        t('finance.june'),
        t('finance.july'),
        t('finance.august'),
        t('finance.september'),
        t('finance.october'),
        t('finance.november'),
        t('finance.december'),
      ];
      return `${t('finance.frequency_yearly')} · ${monthNames[recurring.monthOfYear ?? 1]} ${recurring.dayOfMonth}`;
    }
    case 'intervalYears': {
      const monthNames = [
        '',
        t('finance.january'),
        t('finance.february'),
        t('finance.march'),
        t('finance.april'),
        t('finance.may'),
        t('finance.june'),
        t('finance.july'),
        t('finance.august'),
        t('finance.september'),
        t('finance.october'),
        t('finance.november'),
        t('finance.december'),
      ];
      return `${t('finance.every_n_years').replace('N', String(recurring.interval ?? 2))} · ${monthNames[recurring.monthOfYear ?? 1]} ${recurring.dayOfMonth}`;
    }
    default:
      return `${t('finance.frequency_monthly')} · ${t('finance.day')} ${recurring.dayOfMonth}`;
  }
}

function LoanProgressCard({
  loan,
  accountName,
  isShared,
  isDragging,
  suppressPress,
  onEdit,
  onAmortize,
  expanded,
  onToggleExpanded,
}: {
  loan: LoanRow;
  accountName?: string;
  isShared: boolean;
  isDragging?: boolean;
  suppressPress?: boolean;
  onEdit: () => void;
  onAmortize: () => void;
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  // useTheme remainder: lucide icon `color` props take strings, not vars;
  // shadowColor uses the theme token (no bridge utility for shadows).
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

  React.useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={animatedStyle}>
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={() => {
          if (suppressPress) return;
          router.push(`/finance/loans/${loan.loanId}`);
        }}
        className="border-border bg-card"
        style={[
          styles.itemCard,
          {
            ...shadow({ color: colors.shadow, opacity: 0.04, offsetY: 1, radius: 4, elevation: 1 }),
          },
        ]}
      >
        {/* Header */}
        <View style={styles.cardHeader}>
          <View style={styles.headerLeft}>
            <View style={{ marginRight: 2 }}>
              <GripVertical size={18} color={colors.subtext} />
            </View>
            <View className="bg-input-bg" style={styles.iconBadge}>
              <Landmark size={16} color={colors.primary} />
            </View>
            <TitleM style={styles.itemTitle}>{loan.name}</TitleM>
            <Badge tone="primary" label={`${t('finance.loans')} · ${rateTypeLabel}`} />
            {isShared ? (
              <View style={{ marginLeft: 2 }}>
                <Users size={15} color={colors.subtext} />
              </View>
            ) : null}
          </View>

          <View style={styles.headerActions}>
            <IconButton
              icon={expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              tone="neutral"
              onPress={onToggleExpanded}
              accessibilityLabel={expanded ? t('finance.collapse_loan') : t('finance.expand_loan')}
              style={styles.actionButton}
            />
            <IconButton
              icon={<PiggyBank size={15} />}
              tone="edit"
              onPress={onAmortize}
              accessibilityLabel={t('finance.loan_add_amortization')}
              style={styles.actionButton}
            />
            <IconButton
              icon={<Pencil size={15} />}
              tone="neutral"
              onPress={onEdit}
              accessibilityLabel={t('finance.edit_loan')}
              style={styles.actionButton}
            />
          </View>
        </View>

        {/* Metrics Grid */}
        <View style={styles.metricsGrid}>
          {/* 1. Cuota mensual */}
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.installment_months').toUpperCase()}
            </Caption>
            <Body className="text-danger" style={[styles.metricValue, { fontWeight: '700' }]}>
              {loan.recurringId ? `-${formatFinanceAmount(loan.currentInstallment)}` : '—'}
            </Body>
          </View>

          {/* 2. Capital pendiente */}
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.loan_remaining_principal').toUpperCase()}
            </Caption>
            <Body className="text-text" style={[styles.metricValue, { fontWeight: '600' }]}>
              {formatFinanceAmount(loan.remainingPrincipal)}
            </Body>
          </View>

          {/* 3. Total pagado */}
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.paid').toUpperCase()}
            </Caption>
            <Body className="text-subtext" style={[styles.metricValue, { fontWeight: '600' }]}>
              {formatFinanceAmount(loan.totalPaid)}
            </Body>
          </View>
        </View>

        {/* Progress bar */}
        <View style={styles.progressContainer}>
          <View className="bg-border" style={styles.track}>
            <View
              className="bg-primary"
              style={[styles.bar, { width: `${Math.min(100, progressPercent)}%` }]}
            />
          </View>
          <View style={styles.progressFooter}>
            <Caption color="subtext">
              {`${progressPercent}% ${t('finance.loan_completed')} · ${t('finance.frequency_monthly')} · ${t('finance.day')} ${loan.paymentDay}`}
            </Caption>
            {accountName ? (
              <Caption color="subtext" style={{ fontWeight: '500' }}>
                {accountName}
              </Caption>
            ) : null}
          </View>
        </View>

        {/* Expanded Meta Details */}
        {expanded ? (
          <View className="border-border" style={styles.expandedMetaGrid}>
            <View style={styles.metaCell}>
              <Caption color="subtext" style={styles.metricLabel}>
                {t('finance.interest_rate').toUpperCase()}
              </Caption>
              <Body style={styles.expandedMetaValue}>{`${loan.initialRate}%`}</Body>
            </View>
            <View style={styles.metaCell}>
              <Caption color="subtext" style={styles.metricLabel}>
                {t('finance.loan_plazo').toUpperCase()}
              </Caption>
              <Body style={styles.expandedMetaValue}>{`${loan.termMonths} ${t('finance.months_short')}`}</Body>
            </View>
            <View style={styles.metaCell}>
              <Caption color="subtext" style={styles.metricLabel}>
                {t('wealth.goal_start_date').toUpperCase()}
              </Caption>
              <Body style={styles.expandedMetaValue}>{loan.startDate || '—'}</Body>
            </View>
            <View style={styles.metaCell}>
              <Caption color="subtext" style={styles.metricLabel}>
                {t('finance.loan_next_review').toUpperCase()}
              </Caption>
              <Body style={styles.expandedMetaValue}>{loan.nextReviewDate || '—'}</Body>
            </View>
          </View>
        ) : null}
      </TouchableOpacity>
    </Animated.View>
  );
}

function RecurringCardRow({
  recurring,
  accountName,
  isShared,
  isDragging,
  suppressPress,
  onEdit,
  drawOffer,
}: {
  recurring: RecurringRow;
  accountName?: string;
  isShared: boolean;
  isDragging?: boolean;
  suppressPress?: boolean;
  onEdit: () => void;
  drawOffer?: { amount: number; noCoverage: boolean; onConfirm: () => void } | null;
}) {
  // useTheme remainder: lucide icon `color` props take strings, not vars;
  // shadowColor uses the theme token (no bridge utility for shadows).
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
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={() => {
          if (suppressPress) return;
          onEdit();
        }}
        className="border-border bg-card"
        style={[
          styles.itemCard,
          {
            ...shadow({ color: colors.shadow, opacity: 0.04, offsetY: 1, radius: 4, elevation: 1 }),
          },
        ]}
      >
        {/* Header */}
        <View style={styles.cardHeader}>
          <View style={styles.headerLeft}>
            <View style={{ marginRight: 2 }}>
              <GripVertical size={18} color={colors.subtext} />
            </View>
            <View
              className={isIncome ? 'bg-success-soft' : 'bg-input-bg'}
              style={styles.iconBadge}
            >
              {isIncome ? (
                <ArrowDownLeft size={16} color={colors.success} />
              ) : (
                <ArrowUpRight size={16} color={colors.danger} />
              )}
            </View>
            <TitleM style={styles.itemTitle}>{recurring.name}</TitleM>
            <Badge
              tone={isIncome ? 'success' : 'neutral'}
              label={kindLabel}
            />
            {isShared ? (
              <View style={{ marginLeft: 2 }}>
                <Users size={15} color={colors.subtext} />
              </View>
            ) : null}
          </View>

          <View style={styles.headerActions}>
            <IconButton
              icon={<Pencil size={15} />}
              tone="edit"
              onPress={onEdit}
              accessibilityLabel={t('finance.edit_recurring')}
              style={styles.actionButton}
            />
          </View>
        </View>

        {/* Metrics Grid */}
        <View style={styles.metricsGrid}>
          {/* 1. Importe */}
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.amount').toUpperCase()}
            </Caption>
            <Body
              className={isIncome ? 'text-success' : 'text-danger'}
              style={[styles.metricValue, { fontWeight: '700' }]}
            >
              {`${isIncome ? '+' : '-'}${formatFinanceAmount(recurring.amount)}`}
            </Body>
          </View>

          {/* 2. Frecuencia */}
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.frequency').toUpperCase()}
            </Caption>
            <Body className="text-text" style={[styles.metricValue, { fontWeight: '500' }]}>
              {frequencyLabel}
            </Body>
          </View>

          {/* 3. Cuenta asociada */}
          <View style={styles.metricCell}>
            <Caption color="subtext" style={styles.metricLabel}>
              {t('finance.associated_account').toUpperCase()}
            </Caption>
            <Body className="text-subtext" style={[styles.metricValue, { fontWeight: '500' }]}>
              {accountName || '—'}
            </Body>
          </View>
        </View>

        {/* Draw-down offer (Open Q1b): only when this provisioning recurring's
            payment already exists — confirming writes, never auto-posts. */}
        {drawOffer ? (
          <View className="border-border" style={styles.drawOfferBar}>
            <View style={styles.drawOfferInfo}>
              <PiggyBank size={14} color={colors.primary} />
              <Caption color="subtext">{t('finance.recurring_draw_down')}</Caption>
            </View>
            {drawOffer.noCoverage ? (
              <Button
                label={t('finance.recurring_draw_down_no_coverage')}
                variant="secondary"
                fullWidth={false}
                disabled
              />
            ) : (
              <Button
                label={`${t('finance.recurring_draw_down_confirm')} · ${formatFinanceAmount(drawOffer.amount)}`}
                variant="secondary"
                fullWidth={false}
                onPress={(event) => {
                  event.stopPropagation();
                  drawOffer.onConfirm();
                }}
              />
            )}
          </View>
        ) : null}
      </TouchableOpacity>
    </Animated.View>
  );
}

const PLANNING_ORDER_KEY = 'finance:planning-order:v1';
const PLANNING_ITEM_HEIGHT = 135;

export function RecurrentesScreen() {
  // useTheme remainder: shadowColor uses the theme token (no bridge utility for shadows).
  const { colors } = useTheme();
  const { isLoading, loanRows, recurringRows, categoryTreeForSelector, accounts } =
    useFinancePlanningData();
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
  const annualProvisioning = useAnnualProvisioning();
  const { showConfirm } = useConfirm();
  const recurringYearGrid = useRecurringsView();
  const dragGuardRef = useRef(false);
  // Draw-down offer (Scope 2, Open Q1b): a provisioning recurring whose
  // installment the user has already paid can be drawn from the reserve.
  const { reserves, drawDownFromReserve } = useWealthOverview();
  const { transactions: planningTransactions } = useTransactions({});
  const provisioningReserve = reserves.find((reserve) => reserve.fund.kind === 'provisioning')?.fund ?? null;
  const provisioningIds = useMemo(() => {
    const ids = new Set<string>();
    for (const obligation of annualProvisioning.data?.obligations ?? []) {
      ids.add(String(obligation.parent.id));
      for (const child of obligation.children) ids.add(String(child.id));
    }
    return ids;
  }, [annualProvisioning.data?.obligations]);

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of accounts) {
      map.set(String(acc.id), acc.name);
    }
    return map;
  }, [accounts]);

  const drawOfferFor = (recurring: RecurringRow): {
    amount: number;
    noCoverage: boolean;
    onConfirm: () => void;
  } | null => {
    if (!provisioningReserve || !provisioningIds.has(String(recurring.recurringId))) return null;
    const payment = planningTransactions.find((tx) => tx.recurringId !== undefined && String(tx.recurringId) === String(recurring.recurringId));
    if (!payment || Math.abs(payment.amount) <= 0) return null;
    // Scope 3: an under-covered obligation (catch_up / shortfall) draws only the
    // covered amount — the uncovered remainder was already paid from the account
    // inside the same ordinary payment; a fully covered obligation keeps drawing
    // the full posted payment. At covered = 0 the offer is not actionable.
    const cycle = annualProvisioning.data?.obligations.find(
      (obligation) =>
        String(obligation.parent.id) === String(recurring.recurringId) ||
        obligation.children.some((child) => String(child.id) === String(recurring.recurringId)),
    )?.cycle;
    const offer = cycle
      ? drawdownOfferFor(cycle, payment.amount)
      : { amount: Math.abs(payment.amount), noCoverage: false, remainder: 0 };
    const accountName = accountMap.get(String(payment.accountId)) ?? '—';
    return {
      amount: offer.amount,
      noCoverage: offer.noCoverage,
      onConfirm: () => {
        const message = [
          t('finance.recurring_draw_down_confirm_body', { name: recurring.name, amount: formatFinanceAmount(offer.amount) }),
          ...(offer.remainder > 0
            ? [t('finance.recurring_draw_down_partial_remainder', { remainder: formatFinanceAmount(offer.remainder), account: accountName })]
            : []),
        ].join('\n');
        showConfirm({
          title: t('finance.recurring_draw_down_confirm_title'),
          message,
          cancelLabel: t('common.cancel'),
          confirmLabel: t('common.confirm'),
          onConfirm: () => {
            void drawDownFromReserve({
              emergencyFundId: provisioningReserve.id,
              amount: offer.amount,
              recurringId: String(recurring.recurringId),
              transactionId: String(payment.id),
            });
          },
        });
      },
    };
  };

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

  const planningTotals = useMemo(() => {
    let income = 0;
    let expenses = 0;
    for (const r of recurringRows) {
      const monthly = normalizeRecurringToMonthly(r);
      if (r.kind === 'income') {
        income += monthly;
      } else {
        expenses += monthly;
      }
    }
    for (const l of loanRows) {
      if (l.recurringId) {
        expenses += l.currentInstallment;
      }
    }
    return {
      income,
      expenses,
      net: income - expenses,
    };
  }, [recurringRows, loanRows]);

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

  // DA2 (FULL_UI_AUDIT_FINDINGS.md §6.1, proposal §6.5): desktop renders the
  // full content with the card list in a 52/48 two-column layout; narrow
  // viewports render the mobile summary (3-number totals, deduped entity
  // list with ×N badges, top-2 loan cards, Ver todo drill-in). Large-font
  // mode keeps the full stacked content on either width.
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;
  const isSummary = !wide && !singleColumn;
  const [showFull, setShowFull] = useState(false);
  // LA3 (proposal §6.5, mobile summary): the PREVISIÓN ANUAL year grid is
  // desktop-only content — on mobile it opens from the "Ver año" link; the
  // AnnualProvisioningCard collapses to a chip that opens the card in a sheet.
  const [showYearGrid, setShowYearGrid] = useState(false);
  const [showProvisioningSheet, setShowProvisioningSheet] = useState(false);
  const recurringItems = useMemo(
    () => filteredList.filter((item) => item.type === 'recurring'),
    [filteredList],
  );
  const loanItems = useMemo(
    () => filteredList.filter((item) => item.type === 'loan'),
    [filteredList],
  );
  const groupedEntities = useMemo(
    () => groupRecurringItems(sortedList.filter((item) => item.type === 'recurring')),
    [sortedList],
  );
  const topLoans = useMemo(
    () => sortedList.filter((item) => item.type === 'loan').slice(0, 2),
    [sortedList],
  );

  const renderRecurringRow = (item: UnifiedItem, isDragging?: boolean) => {
    const suppressPress = dragGuardRef.current;
    const recurring = item.recurring as RecurringRow;
    return (
      <View style={{ paddingVertical: 6 }}>
        <RecurringCardRow
          recurring={recurring}
          accountName={accountMap.get(recurring.accountId)}
          isShared={item.isShared}
          isDragging={isDragging}
          suppressPress={suppressPress}
          onEdit={() => openEditRecurringModal(recurring)}
          drawOffer={drawOfferFor(recurring)}
        />
      </View>
    );
  };

  const renderLoanRow = (item: UnifiedItem, isDragging?: boolean) => {
    const suppressPress = dragGuardRef.current;
    const loan = item.loan as LoanRow;
    return (
      <View style={{ paddingVertical: 6 }}>
        <LoanProgressCard
          loan={loan}
          accountName={accountMap.get(loan.accountId)}
          isShared={item.isShared}
          isDragging={isDragging}
          suppressPress={suppressPress}
          expanded={expandedLoans[loan.loanId] ?? false}
          onToggleExpanded={() =>
            setExpandedLoans((current) => ({
              ...current,
              [loan.loanId]: !(current[loan.loanId] ?? false),
            }))
          }
          onEdit={() => openEditLoanModal(loan)}
          onAmortize={() => setAmortizingLoan(loan)}
        />
      </View>
    );
  };

  const renderFullRow = (item: UnifiedItem, isDragging?: boolean) =>
    item.type === 'recurring' ? renderRecurringRow(item, isDragging) : renderLoanRow(item, isDragging);

  const recurringItemHeight = () => Math.round(PLANNING_ITEM_HEIGHT * fontScale);
  const loanItemHeight = (item: UnifiedItem) =>
    Math.round(((expandedLoans[item.loan!.loanId] ?? false) ? 270 : 165) * fontScale);

  const handleReorder = useCallback(
    (orderedKeys: string[]) => {
      dragGuardRef.current = true;
      setTimeout(() => { dragGuardRef.current = false; }, 300);
      setPlanningOrder(orderedKeys);
    },
    [setPlanningOrder],
  );

  // Desktop 52/48 split shares the single persisted planning order: a drop
  // inside one column rewrites that column's keys into the positions they
  // already occupy in the full order, so cross-type interleaving survives.
  const handleReorderSubset = useCallback(
    (subsetKeys: string[]) => {
      const subset = new Set(subsetKeys);
      const incoming = subsetKeys.values();
      const merged = sortedList.map((item) => {
        const key = planningItemKey(item);
        if (!subset.has(key)) return key;
        const next = incoming.next();
        return next.done ? key : next.value;
      });
      handleReorder(merged);
    },
    [sortedList, handleReorder],
  );

  const sortPlanning = useCallback(
    (direction: 'high' | 'low') => {
      const sorted = [...baseList].sort((a, b) => {
        const aVal = a.type === 'loan' ? (a.loan?.currentInstallment ?? 0) : (a.recurring?.amount ?? 0);
        const bVal = b.type === 'loan' ? (b.loan?.currentInstallment ?? 0) : (b.recurring?.amount ?? 0);
        return direction === 'high' ? bVal - aVal : aVal - bVal;
      });
      setPlanningOrder(sorted.map(planningItemKey));
    },
    [baseList, setPlanningOrder],
  );

  // Shared by the full list and the DA2 mobile summary (proposal §6.5 ①).
  const planningTotalsCard =
    baseList.length > 0 ? (
      <View style={styles.topSummaryWrapper}>
        <View
          className="border-border bg-card"
          style={[
            styles.summaryCard,
            {
              ...shadow({ color: colors.shadow, opacity: 0.05, offsetY: 2, radius: 6, elevation: 2 }),
            },
          ]}
        >
          <View style={styles.summaryCol}>
            <Caption color="subtext" style={styles.summaryLabel}>
              {t('finance.total_recurring_income').toUpperCase()}
            </Caption>
            <Body className="text-success" style={styles.summaryTotalAmount}>
              {formatFinanceAmount(planningTotals.income)}
            </Body>
          </View>

          <View className="bg-border" style={styles.summaryDivider} />

          <View style={styles.summaryCol}>
            <Caption color="subtext" style={styles.summaryLabel}>
              {t('finance.total_recurring_expenses').toUpperCase()}
            </Caption>
            <Body className="text-danger" style={styles.summaryTotalAmount}>
              {formatFinanceAmount(planningTotals.expenses)}
            </Body>
          </View>

          <View className="bg-border" style={styles.summaryDivider} />

          <View style={styles.summaryCol}>
            <Caption color="subtext" style={styles.summaryLabel}>
              {t('finance.net_recurring').toUpperCase()}
            </Caption>
            <Body
              className={planningTotals.net >= 0 ? 'text-success' : 'text-danger'}
              style={styles.summaryTotalAmount}
            >
              {formatFinanceSignedAmount(planningTotals.net)}
            </Body>
          </View>
        </View>
      </View>
    ) : null;

  if (isLoading) {
    return <ScreenSkeleton rows={5} />;
  }

  const hasAnyItems = filteredList.length > 0;

  return (
    <Screen scrollable={false} padded={false} safeAreaEdges={['left', 'right']}>
      <View style={{ flex: 1, position: 'relative' }}>
        {/* LA3: the CategoriesStoresBar is full-content chrome — hidden on
            the mobile summary, visible on desktop and the full mobile list. */}
        {(!isSummary || showFull) ? (
          <View style={{ paddingHorizontal: 16 }}>
            <CategoriesStoresBar />
          </View>
        ) : null}

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 100, paddingTop: 12 }}
          keyboardShouldPersistTaps="handled"
        >
          {isSummary && showFull ? (
            <View style={styles.summaryToggleRow}>
              <Button
                label={t('finance.view_less')}
                variant="secondary"
                fullWidth={false}
                onPress={() => setShowFull(false)}
                accessibilityLabel={t('finance.view_less')}
              />
            </View>
          ) : null}
          {/* Top Monthly Recurring Summary Card */}
          {!isSummary || showFull ? (
            <>
              {annualProvisioning.data ? <AnnualProvisioningCard data={annualProvisioning.data} /> : null}
              <RecurringYearGridView data={recurringYearGrid.yearGrid} categories={categoryTreeForSelector} year={recurringYearGrid.year} />
            </>
          ) : null}
          {planningTotalsCard}

          {isSummary && !showFull ? (
            <View style={styles.mobileSummary}>
              {/* LA3 ②: deduped entity rows — a tap opens the full list
                  (the row's members are the full monthly-expanded rows). */}
              {groupedEntities.map((group) => {
                const first = group.members[0];
                const recurring = first?.recurring as RecurringRow | undefined;
                if (!recurring) return null;
                return (
                  <Pressable
                    key={group.key}
                    className="border-border bg-card"
                    style={styles.entitySummaryRow}
                    onPress={() => setShowFull(true)}
                    accessibilityRole="button"
                    accessibilityLabel={`${group.name}, ${formatFinanceAmount(group.monthlyAmount)} ${t('finance.per_month_suffix')}, ${t('finance.view_all')}`}
                  >
                    <View style={{ flex: 1 }}>
                      <Body>{group.name}</Body>
                      <Caption color="subtext">
                        {formatFinanceAmount(group.monthlyAmount)} {t('finance.per_month_suffix')}
                      </Caption>
                    </View>
                    {group.count > 1 ? <Badge label={`×${group.count}`} tone="neutral" /> : null}
                    <ArrowRight size={16} color={colors.subtext} />
                  </Pressable>
                );
              })}

              {topLoans.map((item) => {
                const loan = item.loan as LoanRow;
                return (
                  <View key={planningItemKey(item)} style={styles.mobileLoanSummary}>
                    {renderLoanRow(item)}
                  </View>
                );
              })}

              {/* LA3: desktop-only content collapses to a chip (card in a
                  sheet) and a "Ver año" link (PREVISIÓN ANUAL grid). */}
              {(annualProvisioning.data || recurringYearGrid.yearGrid) ? (
                <View style={styles.mobileSummaryActions}>
                  {annualProvisioning.data ? (
                    <Button
                      label={t('finance.annual_provisioning')}
                      variant="secondary"
                      fullWidth={false}
                      onPress={() => setShowProvisioningSheet(true)}
                      accessibilityLabel={t('finance.annual_provisioning')}
                    />
                  ) : null}
                  <Button
                    label={t('finance.view_year')}
                    variant="secondary"
                    fullWidth={false}
                    onPress={() => setShowYearGrid((current) => !current)}
                    accessibilityState={{ expanded: showYearGrid }}
                    {...({ 'aria-expanded': showYearGrid } as const)}
                  />
                </View>
              ) : null}
              {showYearGrid ? <RecurringYearGridView data={recurringYearGrid.yearGrid} categories={categoryTreeForSelector} year={recurringYearGrid.year} /> : null}

              {baseList.length > 0 ? (
                <Button
                  label={showFull ? t('finance.view_less') : t('finance.view_all')}
                  variant="secondary"
                  onPress={() => setShowFull((current) => !current)}
                />
              ) : null}
            </View>
          ) : null}

          {(isDesktop || !isSummary || showFull) && <View style={styles.fullPlanningContent}>
          {/* Filter Chips & Sort */}
          <View style={styles.filterRow}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <Button
                label={t('finance.filter_all')}
                variant={filter === 'all' ? 'primary' : 'secondary'}
                fullWidth={false}
                onPress={() => setFilter('all')}
                accessibilityState={{ selected: filter === 'all' }}
                {...({ 'aria-pressed': filter === 'all' } as const)}
              />
              <Button
                label={t('finance.filter_recurring')}
                variant={filter === 'recurring' ? 'primary' : 'secondary'}
                fullWidth={false}
                onPress={() => setFilter('recurring')}
                accessibilityState={{ selected: filter === 'recurring' }}
                {...({ 'aria-pressed': filter === 'recurring' } as const)}
              />
              <Button
                label={t('finance.filter_loans')}
                variant={filter === 'loan' ? 'primary' : 'secondary'}
                fullWidth={false}
                onPress={() => setFilter('loan')}
                accessibilityState={{ selected: filter === 'loan' }}
                {...({ 'aria-pressed': filter === 'loan' } as const)}
              />
            </View>
            <View style={{ flex: 1 }} />
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <IconButton
                icon={<ArrowDownWideNarrow size={14} />}
                tone="neutral"
                onPress={() => sortPlanning('high')}
                accessibilityLabel={t('finance.sort_amount_high')}
                style={styles.actionButton}
              />
              <IconButton
                icon={<ArrowUpWideNarrow size={14} />}
                tone="neutral"
                onPress={() => sortPlanning('low')}
                accessibilityLabel={t('finance.sort_amount_low')}
                style={styles.actionButton}
              />
            </View>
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
            <View style={isDesktop ? styles.desktopPlanningColumns : undefined}>
              <View style={isDesktop ? styles.desktopPlanningMain : undefined}>
                <SortableList
                  data={isDesktop ? recurringItems : filteredList}
                  itemHeight={recurringItemHeight}
                  keyExtractor={planningItemKey}
                  onReorder={isDesktop ? handleReorderSubset : handleReorder}
                  renderItem={isDesktop ? renderRecurringRow : renderFullRow}
                />
              </View>
              {isDesktop ? (
                <View style={styles.desktopPlanningRail}>
                  <SortableList
                    data={loanItems}
                    itemHeight={loanItemHeight}
                    keyExtractor={planningItemKey}
                    onReorder={handleReorderSubset}
                    renderItem={renderLoanRow}
                  />
                </View>
              ) : null}
            </View>
          )}
          </View>}

          <View style={{ height: 24 }} />
        </ScrollView>

        <RecurringFormModal
          visible={showRecurringModal}
          onClose={() => setShowRecurringModal(false)}
          form={recurringForm}
          accounts={accounts.map((acc) => ({
            id: acc.id,
            name: acc.name,
            currentBalance: acc.currentBalance,
          }))}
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
          accounts={accounts.map((acc) => ({
            id: acc.id,
            name: acc.name,
            currentBalance: acc.currentBalance,
          }))}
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
          accounts={accounts.map((a) => ({
            id: String(a.id),
            name: a.name,
            currentBalance: a.currentBalance,
          }))}
        />

        {/* LA3 (mobile): the AnnualProvisioningCard collapses to a chip that
            opens the full card in a sheet; desktop renders it inline above. */}
        <Sheet
          visible={showProvisioningSheet}
          onClose={() => setShowProvisioningSheet(false)}
          title={t('finance.annual_provisioning')}
          mode="single"
        >
          {annualProvisioning.data ? (
            <AnnualProvisioningCard data={annualProvisioning.data} />
          ) : (
            <Body color="subtext">{t('finance.annual_provisioning_empty')}</Body>
          )}
        </Sheet>

        <RecurringsScreenFab onAddRecurring={openRecurringModal} onAddLoan={openLoanModal} />
      </View>
    </Screen>
  );
}

function RecurringYearGridView({
  data,
  categories,
  year,
}: {
  data: RecurringYearGrid | undefined;
  categories: Array<{ id: string; name: string }>;
  year: number;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!data) return null;
  const rows = categories.filter((category) => data.yearTotalByCategory[String(category.id)] !== undefined);
  if (rows.length === 0) return null;

  return (
    <View className="bg-card border-border" style={styles.yearGridCard}>
      <Pressable
        onPress={() => setExpanded((p) => !p)}
        style={styles.yearGridHeader}
        accessibilityRole="button"
        accessibilityLabel={t('finance.recurring_year_grid')}
      >
        <View style={styles.yearGridHeaderTitle}>
          <Body style={{ fontWeight: '800' }}>{t('finance.recurring_year_grid')}</Body>
          <Badge tone="neutral" label={`${rows.length}`} />
        </View>
        <IconButton
          icon={expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          tone="neutral"
          accessibilityRole={undefined}
          aria-hidden
          tabIndex={-1}
          style={[styles.actionButton, { pointerEvents: 'none' }]}
        />
      </Pressable>

      {expanded ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View>
            <View style={styles.yearGridRow}>
              <Caption style={styles.yearGridName} color="subtext">{t('finance.category')}</Caption>
              {Array.from({ length: 12 }, (_, index) => (
                <Caption key={index} style={styles.yearGridCell} color="subtext">
                  {index + 1}
                </Caption>
              ))}
            </View>
            {rows.map((category) => (
              <View key={String(category.id)} style={styles.yearGridRow}>
                <Caption style={styles.yearGridName}>{category.name}</Caption>
                {Array.from({ length: 12 }, (_, index) => (
                  <Caption key={index} style={styles.yearGridCell}>
                    {formatFinanceAmount(data.byCategoryMonth[String(category.id)]?.[`${year}-${String(index + 1).padStart(2, '0')}`] ?? 0)}
                  </Caption>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  topSummaryWrapper: {
    marginBottom: 12,
  },
  summaryCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  summaryCol: {
    flex: 1,
    gap: 4,
  },
  summaryLabel: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  summaryDivider: {
    width: 1,
    height: 36,
    marginHorizontal: 8,
  },
  summaryTotalAmount: {
    fontSize: 18,
    fontWeight: '800',
  },
  mobileSummary: {
    gap: 8,
    marginBottom: 12,
  },
  entitySummaryRow: {
    minHeight: 58,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  mobileLoanSummary: {
    marginTop: 2,
  },
  mobileSummaryActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  summaryToggleRow: {
    marginBottom: 8,
  },
  fullPlanningContent: {
    width: '100%',
  },
  desktopPlanningColumns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
  },
  desktopPlanningMain: {
    flex: 52,
    minWidth: 0,
  },
  desktopPlanningRail: {
    flex: 48,
    minWidth: 0,
  },
  yearGridCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 8,
    marginBottom: 12,
  },
  yearGridHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  yearGridHeaderTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  yearGridRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 28,
  },
  yearGridName: {
    width: 150,
    paddingRight: 8,
  },
  yearGridCell: {
    width: 78,
    textAlign: 'right',
    paddingHorizontal: 4,
  },
  filterRow: {
    marginBottom: 12,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  itemCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    flex: 1,
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionButton: {
    width: 32,
    height: 32,
  },
  metricsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  metricCell: {
    flex: 1,
    gap: 3,
  },
  metricLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  metricValue: {
    fontSize: 15,
    marginTop: 1,
  },
  drawOfferBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  drawOfferInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  progressContainer: {
    gap: 6,
    marginTop: 2,
  },
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  bar: {
    height: '100%',
    borderRadius: 3,
  },
  progressFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  expandedMetaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderTopWidth: 1,
    paddingTop: 10,
    marginTop: 4,
    gap: 12,
  },
  metaCell: {
    width: '46%',
    gap: 2,
  },
  expandedMetaValue: {
    fontSize: 14,
    fontWeight: '600',
  },
});
