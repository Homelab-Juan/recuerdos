import { getLocale, t } from '@/i18n';
import { Body, Button, Caption, Card, DataCard, DataCardSection, Micro, StatCard, StatIcon, SwipeableTabs, TitleM } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { Pencil, RefreshCw } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { LoanFormModal } from '../components/forms/LoanFormModal';
import { AmortizationFormModal } from '../components/forms/AmortizationFormModal';
import { LoanBalanceAdjustmentModal } from '../components/forms/LoanBalanceAdjustmentModal';
import { RateReviewSheet } from '../components/forms/RateReviewSheet';
import { useLoanForm } from '../hooks/useLoanForm';
import { useAmortizationForm } from '../hooks/useAmortizationForm';
import { useRateReviewForm } from '../hooks/useRateReviewForm';
import { useVisibleAccounts } from '../hooks/useFinanceSharing';
import {
  useLoanDetail,
  type AmortizationEvent,
  type LoanDetail,
  type LoanTranche,
} from '../hooks/useLoanDetail';
import { LoanAmortizationEventsList } from '../components/loan/LoanAmortizationEventsList';
import { LoanInterestByYearChart } from '../components/loan/LoanInterestByYearChart';
import { LoanRatePeriodsList } from '../components/loan/LoanRatePeriodsList';
import { LoanReviewBanner } from '../components/loan/LoanReviewBanner';
import { LoanScheduleList } from '../components/loan/LoanScheduleList';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks/useResponsiveLayout';
import { flattenCategoryTree } from '../utils';
import type { FinanceCategory } from '../types/finance.types';

type LoanDetailScreenProps = {
  loanId: string;
};

function formatCurrency(amount: number): string {
  const locale = getLocale();
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'en-US', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function isCompleted(loan: LoanDetail): boolean {
  return loan.completedAt !== undefined;
}

function isVariable(loan: LoanDetail): boolean {
  return loan.rateType === 'variable' || loan.rateType === 'mixed';
}

/**
 * Format a months count as "Xm | Ya Zm" (es: "a" for año) /
 * "Xm | Yy Zm" (en: "y" for year), or just "Xm" when the count
 * is less than 12 months. i18n'd — the "a" / "y" / "m" suffixes
 * are part of the translation key so non-Latin locales can
 * override them. The leading "{months}m" carries the precise
 * month count alongside the rounded year+month form so the
 * user always sees the exact number too.
 *
 * Examples (es):
 *   formatYearsMonths(83)  → "83m | 6a 11m"
 *   formatYearsMonths(7)   → "7m"
 *   formatYearsMonths(0)   → "0m"
 */
function formatYearsMonths(months: number): string {
  if (months < 12) return t('finance.loan_months_only', { months });
  const years = Math.floor(months / 12);
  const rem = months % 12;
  return t('finance.loan_years_months', { months, years, remMonths: rem });
}

export function LoanDetailScreen({ loanId }: LoanDetailScreenProps) {
  // useTheme remainder: DataCard `progress.color`/`overColor` are string props, not vars.
  const { colors } = useTheme();
  const router = useRouter();
  const { singleColumn } = useResponsiveLayout();
  // Desktop renders a 55/45 two-column full ledger (status + stats on the
  // left, schedule + events + adjustments on the right); narrow viewports
  // render the mobile status hero + tabs (summary / schedule / adjustments);
  // large-font mode keeps the single-column full stack.
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;
  const isMobile = !wide && !singleColumn;
  const { accounts } = useVisibleAccounts();
  const detail = useLoanDetail(loanId);
  const setNextReviewDate = detail.setNextReviewDate;
  const [activeTab, setActiveTab] = useState(0);
  // Fetch the full category tree for the loan's edit modal. We use
  // the flattened-with-depth form so the picker indents
  // subcategories (same UX as Movimientos).
  const categoryTree = useMemo(
    () => flattenCategoryTree((detail.categories ?? []) as unknown as FinanceCategory[]),
    [detail.categories],
  );

  // Local form: edit + amortize + rate review.
  // All hooks above the early return to keep hook order stable.
  const loanForm = useLoanForm();
  const amortizationForm = useAmortizationForm(loanId as any, detail.loan?.accountId as any);
  const rateReviewForm = useRateReviewForm(loanId as any);

  const [editOpen, setEditOpen] = useState(false);
  const [amortizationOpen, setAmortizationOpen] = useState(false);
  const [rateReviewOpen, setRateReviewOpen] = useState(false);
  const [balanceAdjustmentOpen, setBalanceAdjustmentOpen] = useState(false);

  if (detail.isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 32 }}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  // EA2 (proposal §6.11 not-found): a Card with the headline + a
  // primary "Volver a Recurrentes" button (no generic empty state).
  if (!detail.loan) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <Card style={{ marginTop: 16, gap: 12, alignItems: 'center' }}>
          <TitleM style={{ textAlign: 'center' }}>{t('finance.loan_not_found_title')}</TitleM>
          <Caption color="subtext" style={{ textAlign: 'center' }}>
            {t('finance.loan_not_found_description')}
          </Caption>
          <Button
            label={t('finance.loan_not_found_back')}
            variant="primary"
            fullWidth={false}
            onPress={() => router.replace('/finance/loans')}
          />
        </Card>
      </Screen>
    );
  }

  const loan = detail.loan;
  const completed = isCompleted(loan);
  // The denormalized `remainingPrincipal` on the loan doc is only
  // updated by explicit `recordAmortization` events; the recurring
  // installments (which are the source of truth for a long-running
  // loan) reduce the principal implicitly. The detail view uses the
  // EFFECTIVE remaining principal — `originalPrincipal - totalPaid` —
  // as the source of truth, and the same for the progress bar.
  const effectiveRemaining = detail.effectiveRemainingPrincipal;
  const totalPaid = detail.totalPaid;
  const progress =
    detail.originalPrincipal > 0
      ? Math.max(0, Math.min(1, totalPaid / detail.originalPrincipal))
      : 0;
  const trancheList: LoanTranche[] = detail.tranches;
  const amortList: AmortizationEvent[] = detail.amortizationEvents;

  // Grid sizing for the centered stat cards (matches dashboard).
  const statCardStyle = [
    {
      width: singleColumn ? ('100%' as const) : ('48%' as const),
      flexGrow: 1,
    },
  ];

  const openEdit = () => {
    loanForm.loadForEditing({
      loanId: loan._id as any,
      name: loan.name,
      // The form's "Cantidad prestada" field is pre-filled from
      // the loan's ORIGINAL disbursement (the v2 schema design
      // keeps this value immutable across edits). The walker
      // output (`effectiveRemaining`) would corrupt the
      // disbursement on save.
      originalPrincipal: detail.originalPrincipal,
      startDate: loan.startDate,
      termMonths: loan.termMonths,
      paymentDay: loan.paymentDay,
      rateType: loan.rateType,
      initialRate: loan.initialRate,
      ...(loan.mixedFixedMonths !== undefined ? { mixedFixedMonths: loan.mixedFixedMonths } : {}),
      ...(loan.nextReviewDate !== undefined ? { nextReviewDate: loan.nextReviewDate } : {}),
      accountId: loan.accountId as any,
      // The category lives on the loan's recurring; use the
      // value surfaced by getLoanDetail so the picker pre-selects
      // the saved category on reopen.
      ...(detail.categoryId !== undefined ? { categoryId: detail.categoryId as any } : {}),
      // The user-saved first-installment override (if any) must
      // also be forwarded to the form, otherwise the field falls
      // back to the engine's value on reopen and the override is
      // silently lost.
      ...(loan.firstInstallmentOverride !== undefined
        ? { firstInstallmentOverride: loan.firstInstallmentOverride }
        : {}),
      ...(loan.weekendRule !== undefined ? { weekendRule: loan.weekendRule } : {}),
      userId: loan.userId as any,
    });
    setEditOpen(true);
  };

  // XA2 §6.11: each block is composed once and placed per
  // rendition (desktop 55/45, mobile summary, full single
  // column) so the data is identical everywhere.
  const topCard = (
    // Top card: NOT wrapped in DataCardSection — the DataCard
    // is itself a Card, and nesting it inside a DataCardSection
    // (also a Card) produced a Card-in-a-Card visual.
    <DataCard
      title={loan.name}
      shared={false}
      badge={
        completed
          ? { label: t('finance.loan_completed'), tone: 'success' }
          : loan.isImport
            ? { label: t('finance.loan_import_badge'), tone: 'primary' }
            : { label: rateTypeLabel(loan.rateType), tone: 'neutral' }
      }
      actions={
        completed
          ? undefined
          : [
              {
                icon: <Pencil size={18} />,
                tone: 'edit',
                onPress: openEdit,
                accessibilityLabel: t('finance.edit_loan'),
              },
              {
                icon: <RefreshCw size={18} />,
                tone: 'neutral',
                onPress: () => setBalanceAdjustmentOpen(true),
                accessibilityLabel: t('finance.loan_balance_adjustment_title'),
              },
            ]
      }
      progress={{
        ratio: progress,
        color: colors.primary,
        overColor: colors.success,
        // The "X %" label rendered to the right of the bar makes
        // the precise share unambiguous (e.g. "11 %" for the
        // canonical 14-month walk).
        showPercent: true,
      }}
      // The `amount` slot is the "useful information" row
      // rendered directly under the progress bar: `Capital
      // pendiente` (what the user still owes), with the `hint`
      // slot adding the original disbursement so both numbers
      // are in one glance.
      amount={{
        label: t('finance.loan_remaining_principal'),
        value: formatCurrency(effectiveRemaining),
      }}
      hint={`${t('finance.loan_original_principal')}: ${formatCurrency(detail.originalPrincipal)}`}
      accessibilityLabel={loan.name}
    />
  );

  const summaryGrid = (
    // Lower stat grid: 6 cards, NOT wrapped in DataCardSection
    // (each StatCard is itself a Card). The user wanted: cuota
    // actual, interés, cuotas restantes, total pagado, total
    // pagado sin intereses, intereses pagados.
    <SummaryGrid
      loan={loan}
      effectiveRemaining={effectiveRemaining}
      totalPaid={totalPaid}
      totalPrincipal={detail.interestBreakdown?.totalPrincipal ?? 0}
      totalInterest={detail.interestBreakdown?.totalInterest ?? 0}
      installmentsRemaining={detail.installmentsRemaining}
      statCardStyle={statCardStyle}
      onOpenAmortization={() => setAmortizationOpen(true)}
      onOpenRateReview={() => setRateReviewOpen(true)}
      showRateReviewButton={isVariable(loan)}
    />
  );

  const reviewBanner = (
    <ReviewBannerSection
      loan={loan}
      notifications={detail.notifications}
      onSetNextReview={(dayKey) => setNextReviewDate(dayKey)}
      inset={!isDesktop}
    />
  );

  const balanceAdjustment = detail.balanceAdjustments[0] ? (
    <View
      className="bg-card-alt"
      style={{
        marginTop: 16,
        padding: 12,
        borderRadius: 12,
        gap: 4,
      }}
    >
      <Caption color="subtext">{t('finance.loan_balance_adjustment_title')}</Caption>
      <Body style={{ fontWeight: '600' }}>
        {formatCurrency(detail.balanceAdjustments[0].bankBalance)} · {detail.balanceAdjustments[0].dayKey}
      </Body>
      {detail.interestBreakdown ? (
        <Caption color="subtext">
          {t('finance.loan_balance_adjustment_difference', {
            amount: formatCurrency(
              detail.balanceAdjustments[0].bankBalance - detail.interestBreakdown.remainingPrincipal,
            ),
          })}
        </Caption>
      ) : null}
    </View>
  ) : null;

  const schedule = (
    <DataCardSection
      title={t('finance.loan_schedule')}
      style={{ marginTop: 16 }}
      density="compact"
    >
      <LoanScheduleList rows={detail.schedule} />
    </DataCardSection>
  );

  // Rate periods: only meaningful for variable or mixed loans.
  // For a `fixed` loan the rate never changes, so the section is
  // omitted (it would just show a single row duplicating the
  // loan's initial rate).
  const ratePeriods =
    loan.rateType !== 'fixed' ? (
      <DataCardSection
        title={t('finance.loan_rate_periods')}
        style={{ marginTop: 16 }}
        density="compact"
      >
        <LoanRatePeriodsList tranches={trancheList} />
      </DataCardSection>
    ) : null;

  const amortizationEvents = (
    <DataCardSection
      title={t('finance.loan_amortization_events')}
      style={{ marginTop: 16 }}
      density="compact"
    >
      <LoanAmortizationEventsList events={amortList} />
    </DataCardSection>
  );

  const interestByYear = detail.interestBreakdown ? (
    <DataCardSection
      title={t('finance.loan_interest_by_year')}
      style={{ marginTop: 16 }}
      density="compact"
    >
      <LoanInterestByYearChart
        interestByYear={detail.interestBreakdown.byYear}
        feeTotal={detail.feeTotal}
        events={amortList}
      />
    </DataCardSection>
  ) : null;

  // Imported loan disclaimer: past interest data is not
  // available since the pre-import period was never recorded.
  const importDisclaimer = loan.isImport ? (
    <View style={{ gap: 8, marginTop: 16 }}>
      {loan.installmentsAlreadyPaid !== undefined ? (
        <View
          className="bg-card-alt"
          style={{
            borderRadius: 12,
            padding: 12,
          }}
        >
          <Caption color="subtext">
            {t('finance.loan_installments_paid_display', {
              paid: loan.installmentsAlreadyPaid,
              total: loan.termMonths,
            })}
          </Caption>
        </View>
      ) : null}
      <View
        className="bg-card-alt"
        style={{
          borderRadius: 12,
          padding: 12,
        }}
      >
        <Caption color="subtext">
          {t('finance.loan_import_past_interest_disclaimer')}
        </Caption>
      </View>
    </View>
  ) : null;

  let screenContent: React.ReactNode;

  if (isMobile) {
    // Mobile: status hero + tabs (summary / schedule / adjustments) —
    // the whole ledger is reachable without a "ver detalle completo" gate.
    screenContent = (
      <>
        <LoanMobileSummary
          loan={loan}
          completed={completed}
          originalPrincipal={detail.originalPrincipal}
          effectiveRemaining={effectiveRemaining}
          progress={progress}
          installmentsRemaining={detail.installmentsRemaining}
          onEdit={openEdit}
        />
        <SwipeableTabs activeIndex={activeTab} onChangeTab={setActiveTab}>
          <SwipeableTabs.Screen title={t('finance.loan_tab_summary')}>
            {summaryGrid}
            {reviewBanner}
            {balanceAdjustment}
          </SwipeableTabs.Screen>
          <SwipeableTabs.Screen title={t('finance.loan_tab_schedule')}>
            {schedule}
          </SwipeableTabs.Screen>
          <SwipeableTabs.Screen title={t('finance.loan_tab_adjustments')}>
            {ratePeriods}
            {amortizationEvents}
            {interestByYear}
            {importDisclaimer}
          </SwipeableTabs.Screen>
        </SwipeableTabs>
      </>
    );
  } else if (isDesktop) {
    // Desktop: full ledger — status + stats on the left, schedule +
    // events + adjustments side by side on the right.
    screenContent = (
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 16 }}>
        <View style={{ width: '55%' }}>
          {topCard}
          {summaryGrid}
        </View>
        <View style={{ width: '45%' }}>
          {reviewBanner}
          {schedule}
          {ratePeriods}
          {amortizationEvents}
          {balanceAdjustment}
          {interestByYear}
          {importDisclaimer}
        </View>
      </View>
    );
  } else {
    screenContent = (
      <>
        {topCard}
        {summaryGrid}
        {reviewBanner}
        {schedule}
        {ratePeriods}
        {amortizationEvents}
        {balanceAdjustment}
        {interestByYear}
        {importDisclaimer}
      </>
    );
  }

  return (
    <>
      <Screen
        scrollable
        keyboardAware
        bottomOffset={79}
        safeAreaEdges={['left', 'right']}
      >
        {screenContent}
        <View style={{ height: 24 }} />
      </Screen>

      <LoanFormModal
        visible={editOpen}
        onClose={() => setEditOpen(false)}
        form={loanForm}
        accounts={accounts.map((a) => ({ id: String(a.id), name: a.name, currentBalance: a.currentBalance }))}
        categories={categoryTree.map((c) => ({
          id: c.id,
          name: c.name,
          depth: c.depth,
          color: c.color,
        }))}
        // What the user actually pays today. Shown in the live
        // preview until the user types in an engine-affecting
        // field (which switches the preview to live-recompute).
        initialInstallment={loan.currentInstallment}
        // Surfaced so the edit form can show a read-only "Resumen"
        // with how much has been paid and how much was interest.
        // The breakdown is already computed by getLoanDetail; we
        // only pass the two totals to keep the modal decoupled
        // from the breakdown type.
        summary={{
          totalPaid,
          totalInterest: detail.interestBreakdown?.totalInterest ?? 0,
        }}
      />

      <AmortizationFormModal
        visible={amortizationOpen}
        onClose={() => setAmortizationOpen(false)}
        form={amortizationForm}
        remainingPrincipal={effectiveRemaining}
        accounts={accounts.map((a) => ({ id: String(a.id), name: a.name, currentBalance: a.currentBalance }))}
      />

      <RateReviewSheet
        visible={rateReviewOpen}
        onClose={() => setRateReviewOpen(false)}
        form={rateReviewForm}
        currentRate={loan.initialRate}
      />

      <LoanBalanceAdjustmentModal
        visible={balanceAdjustmentOpen}
        onClose={() => setBalanceAdjustmentOpen(false)}
        loanId={loan._id as any}
        userId={loan.userId as any}
        loanStartDate={loan.startDate}
        calculatedBalance={effectiveRemaining}
        onSaved={() => undefined}
      />
    </>
  );
}

function rateTypeLabel(rateType: 'fixed' | 'variable' | 'mixed'): string {
  switch (rateType) {
    case 'fixed':
      return t('finance.loan_kind_fixed');
    case 'variable':
      return t('finance.loan_kind_variable');
    case 'mixed':
      return t('finance.loan_kind_mixed');
  }
}

type SummaryGridProps = {
  loan: LoanDetail;
  effectiveRemaining: number;
  totalPaid: number;
  /**
   * Sum of principal across every executed installment (recurring
   * + amortization events). Already computed by `getLoanDetail`'s
   * breakdown walker; passed in to keep `SummaryGrid` decoupled
   * from the breakdown type. This is the "Total pagado sin
   * intereses" stat.
   */
  totalPrincipal: number;
  /**
   * Sum of interest across every executed installment. This is
   * the "Intereses pagados" stat.
   */
  totalInterest: number;
  /**
   * Installments left in the schedule (prorated + regulars
   * minus what the merged stream already covers). This is the
   * "Cuotas restantes" stat.
   */
  installmentsRemaining: number;
  statCardStyle: Array<{ width: '100%' | '48%'; flexGrow: number }>;
  onOpenAmortization: () => void;
  onOpenRateReview: () => void;
  showRateReviewButton: boolean;
};

function SummaryGrid({
  loan,
  totalPaid,
  totalPrincipal,
  totalInterest,
  installmentsRemaining,
  statCardStyle,
  onOpenAmortization,
  onOpenRateReview,
  showRateReviewButton,
}: SummaryGridProps) {
  // useTheme remainder: `tint` is an arbitrary caller string prop, not a var.
  const { colors } = useTheme();
  return (
    <View style={{ gap: 8, marginTop: 16 }}>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          paddingHorizontal: 4,
          paddingBottom: 4,
          gap: 6,
        }}
      >
        <StatCard
          density="compact"
          leading={<StatIcon emoji="💳" />}
          label={t('finance.loan_current_installment').toUpperCase()}
          value={formatCurrency(loan.currentInstallment)}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle as any}
          contentAlign="center"
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="📊" />}
          label={t('finance.loan_interest_rate').toUpperCase()}
          value={`${loan.initialRate}%`}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle as any}
          contentAlign="center"
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="📅" />}
          label={t('finance.loan_installments_remaining').toUpperCase()}
          // Convert the raw month count to a more readable
          // "Xy Ym" / "Xm" form (i18n'd — see loan_years_months /
          // loan_months_only). 83 months becomes "6y 11m"; 7
          // months stays "7m".
          value={formatYearsMonths(installmentsRemaining)}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle as any}
          contentAlign="center"
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="💸" />}
          label={t('finance.loan_total_paid').toUpperCase()}
          value={formatCurrency(totalPaid)}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle as any}
          contentAlign="center"
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="💰" />}
          label={t('finance.loan_principal_paid').toUpperCase()}
          value={formatCurrency(totalPrincipal)}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle as any}
          contentAlign="center"
        />
        <StatCard
          density="compact"
          leading={<StatIcon emoji="📈" />}
          label={t('finance.loan_interest_paid').toUpperCase()}
          value={formatCurrency(totalInterest)}
          labelNumberOfLines={2}
          valueNumberOfLines={2}
          cardStyle={statCardStyle as any}
          contentAlign="center"
        />
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
        <ActionButton
          icon={<StatIcon emoji="📉" />}
          label={t('finance.loan_add_amortization')}
          onPress={onOpenAmortization}
          tint={colors.actionEdit}
        />
        {showRateReviewButton ? (
          <ActionButton
            icon={<StatIcon emoji="🔄" />}
            label={t('finance.loan_rate_review')}
            onPress={onOpenRateReview}
            tint={colors.actionEdit}
          />
        ) : null}
      </View>
    </View>
  );
}

function ActionButton({
  icon,
  label,
  onPress,
  tint,
}: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  tint?: string;
}) {
  // useTheme remainder: `tint` is an arbitrary caller string prop (no var
  // bridge for caller overrides); radius tokens are structural.
  const { colors, tokens } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flex: 1,
        backgroundColor: tint ?? colors.actionEdit,
        borderRadius: tokens.radius.md,
        paddingVertical: 10,
        paddingHorizontal: 8,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {icon}
      <Body style={{ fontWeight: '600' }}>{label}</Body>
    </Pressable>
  );
}

type LoanMobileSummaryProps = {
  loan: LoanDetail;
  completed: boolean;
  originalPrincipal: number;
  effectiveRemaining: number;
  progress: number;
  installmentsRemaining: number;
  onEdit: () => void;
};

/**
 * Mobile status hero: ① 3 numbers in one row (Cant. prestada /
 * Restante / Cuota actual); ② progress bar + "N cuotas restantes";
 * ③ one action ("Editar"). Below it, the SwipeableTabs carry the
 * full ledger (summary / schedule / adjustments).
 */
function LoanMobileSummary({
  loan,
  completed,
  originalPrincipal,
  effectiveRemaining,
  progress,
  installmentsRemaining,
  onEdit,
}: LoanMobileSummaryProps) {
  // useTheme remainder: progress fill `colors.primary` is a string prop.
  const { colors } = useTheme();
  const clamped = Math.max(0, Math.min(1, progress));
  const pct = Math.round(clamped * 100);
  const badgeLabel = completed
    ? t('finance.loan_completed')
    : loan.isImport
      ? t('finance.loan_import_badge')
      : rateTypeLabel(loan.rateType);
  return (
    <Card style={{ marginTop: 16, gap: 12 }}>
      <View className="flex-row items-center gap-2" style={{ flexWrap: 'wrap' }}>
        <TitleM>{loan.name}</TitleM>
        <View
          className={
            completed
              ? 'bg-success-soft border-border'
              : loan.isImport
                ? 'bg-primary-soft border-border'
                : 'bg-card border-border'
          }
          style={{ borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}
        >
          <Caption style={{ fontWeight: '700' }}>{badgeLabel}</Caption>
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <MobileSummaryStat
          label={t('finance.loan_original_principal')}
          value={formatCurrency(originalPrincipal)}
        />
        <MobileSummaryStat
          label={t('finance.loan_remaining_principal')}
          value={formatCurrency(effectiveRemaining)}
        />
        <MobileSummaryStat
          label={t('finance.loan_current_installment')}
          value={formatCurrency(loan.currentInstallment)}
        />
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View className="bg-border" style={{ flex: 1, height: 6, borderRadius: 3, overflow: 'hidden' }}>
          <View
            style={{
              height: '100%',
              width: `${pct}%`,
              borderRadius: 3,
              backgroundColor: clamped > 1 ? colors.success : colors.primary,
            }}
          />
        </View>
        <Caption
          color="primary"
          style={{ fontWeight: '700', minWidth: 36, textAlign: 'right' }}
          accessibilityLabel={`${pct} percent`}
        >
          {`${pct} %`}
        </Caption>
      </View>

      <Caption color="subtext">
        {t('finance.loan_remaining_count', { months: formatYearsMonths(installmentsRemaining) })}
      </Caption>

      <ActionButton icon={<Pencil size={18} />} label={t('finance.edit_loan')} onPress={onEdit} />
    </Card>
  );
}

function MobileSummaryStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, minWidth: 0, gap: 2, alignItems: 'center' }}>
      <Micro color="subtext" style={{ letterSpacing: 0.4 }} numberOfLines={2}>
        {label}
      </Micro>
      <Body
        color="text"
        style={{ fontWeight: '600', fontSize: 14, textAlign: 'center' }}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Body>
    </View>
  );
}

type ReviewBannerSectionProps = {
  loan: LoanDetail;
  notifications: { _id: string; kind: 'loan_rate_review' | 'loan_rate_overdue'; dayKey: string }[];
  onSetNextReview: (dayKey: string | null) => Promise<void>;
  /**
   * When false the banner is not inset 16px from the screen edge
   * (desktop two-column rendition where the column already
   * provides the layout).
   */
  inset?: boolean;
};

function ReviewBannerSection({ loan, notifications, onSetNextReview, inset = true }: ReviewBannerSectionProps) {
  if (notifications.length === 0) return null;
  const active = notifications[0];
  return (
    <View style={{ paddingHorizontal: inset ? 16 : 0, marginTop: 12 }}>
      <LoanReviewBanner
        kind={active.kind}
        dayKey={active.dayKey}
        onDismiss={async () => {
          await onSetNextReview(null);
        }}
        onAccept={async () => {
          await onSetNextReview(null);
        }}
      />
    </View>
  );
}
