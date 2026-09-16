import { getLocale, t } from '@/i18n';
import { Body, Input, Caption } from '@/shared/ui/components';
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { DayOfMonthPicker } from '@/shared/ui/components/sheets/DayOfMonthPicker';
import { EntityPickerField } from '@/shared/ui/components/sheets/EntityPickerField';
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { useTheme } from '@/shared/ui/theme';
import { useAccountForm, useCategoryForm } from '@/domains/finance/hooks';
import type { Id } from '@/convex/_generated/dataModel';
import { AccountFormModal, CategoryFormModal } from '@/domains/finance/components/forms';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Switch, View, type ViewStyle } from 'react-native';

import { FormSection } from '@/shared/ui/components/sheets/FormSection';

import type { CategoryPickerCategory } from '../../types/finance.types';

import { formatFinanceAmount } from '../../utils';

import { dayDiff } from '@/shared/utils/dateUtils';
import { frenchInstallment, proratedFirstInstallment } from '@/lib/repositories/finance/loanMath';
import type { UseLoanFormReturn } from '../../hooks/useLoanForm';

type LoanFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseLoanFormReturn;
  accounts?: { id: string; name: string; currentBalance: number }[];
  /**
   * Flattened category tree (depth-first). Each row may carry an
   * optional `depth` (0 = root) so the picker can indent
   * subcategories — same UX as Movimientos.
   */
  categories?: CategoryPickerCategory[];
  /**
   * Read-only loan summary, rendered in edit mode so the user
   * can see how much has been paid (and how much of that was
   * interest) before saving. Only the detail screen has this
   * data readily available — when the modal is opened from
   * elsewhere (e.g. the planning tab list), this prop is
   * omitted and the Resumen block is hidden.
   */
  summary?: { totalPaid: number; totalInterest: number };
  /**
   * The loan's stored `currentInstallment` — what the user
   * actually pays today. Shown in the live-preview block on
   * edit UNTIL the user types in any field that affects the
   * engine (principal / rate / term / startDate / paymentDay).
   * This mirrors the same principle as the `updateLoan` server-
   * side check: opening the form must never trigger a silent
   * recompute, only actual user-driven changes do. Create mode
   * ignores this prop (there's no stored installment yet).
   */
  initialInstallment?: number;
};

function formatNumberInput(value: string): string {
  if (!value) return value;
  const normalized = value.replace(',', '.');
  const num = Number.parseFloat(normalized);
  if (!Number.isFinite(num)) return value;

  const [intPart, decPart] = normalized.split('.');
  const locale = getLocale();
  const thousandSep = locale === 'es' ? '.' : ',';
  const decimalSep = locale === 'es' ? ',' : '.';
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, thousandSep);
  return decPart !== undefined ? `${formattedInt}${decimalSep}${decPart}` : formattedInt;
}

function formatCurrency(amount: number): string {
  const locale = getLocale();
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'en-US', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

const RATE_TYPE_OPTIONS = [
  { value: 'fixed' as const, label: t('finance.loan_kind_fixed') },
  { value: 'variable' as const, label: t('finance.loan_kind_variable') },
  { value: 'mixed' as const, label: t('finance.loan_kind_mixed') },
];

export function LoanFormModal({ visible, onClose, form, accounts, categories, summary, initialInstallment }: LoanFormModalProps) {
  const { showConfirm } = useConfirm();
  // useTheme remainder: Switch track/thumbColor + ChipGroup selectedTint take plain color strings;
  // tokens.radius/shadows are structural values, not colors.
  const { colors, tokens } = useTheme();
  const isReadOnly = form.isEditing && !form.isOwned;

  // Local "touched" flag for the first-installment override field.
  // When false, the input displays the engine's TIN/365 × days
  // estimate (or the stored override on edit). When true, it
  // displays whatever the user has typed. The "Restablecer" link
  // resets this flag and clears the form field, sending `null` on
  // save (which clears the stored override).
  const [overrideTouched, setOverrideTouched] = useState(false);

  // Local "touched" flag for the live-installment-preview block.
  // When false (the user hasn't typed in any engine-affecting
  // field), the preview shows the stored `currentInstallment` (the
  // value the user actually pays today). When true (the user has
  // typed in principal / rate / term / startDate / paymentDay),
  // the preview switches to live-recompute so the user sees what
  // the new value would be before they save. Reset when the modal
  // opens so the "untouched" state is the default.
  const [previewTouched, setPreviewTouched] = useState(false);
  useEffect(() => {
    if (visible) setPreviewTouched(false);
  }, [visible]);

  // FA2 (proposal §7.5): section open state. Narrow viewports start
  // with only the first section open (progressive disclosure);
  // desktop / large-font mode show every section as a labeled
  // group (FormSection ignores `open` there).
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    basico: true,
    interes: false,
    fechas: false,
  });
  useEffect(() => {
    if (visible) setOpenSections({ basico: true, interes: false, fechas: false });
  }, [visible]);
  const toggleSection = useCallback(
    (id: string) => setOpenSections((s) => ({ ...s, [id]: !s[id] })),
    [],
  );

  // Live preview of the engine output (first prorated installment +
  // regular French installment). Updates as the user types.
  const preview = useMemo(() => {
    const principal = Number.parseFloat(form.principal.replace(',', '.'));
    const rate = Number.parseFloat(form.initialRate.replace(',', '.'));
    const term = Number.parseInt(form.termMonths, 10);
    const day = Number.parseInt(form.paymentDay, 10);
    if (!Number.isFinite(principal) || principal <= 0) return null;
    if (!Number.isFinite(rate) || rate < 0) return null;
    if (!Number.isFinite(term) || term <= 0) return null;
    if (!Number.isFinite(day) || day < 0 || day > 31) return null;
    try {
      const prorated = proratedFirstInstallment({
        principal,
        annualRate: rate,
        termMonths: term,
        startDate: form.startDate,
        paymentDay: day,
        forceProrating: form.hasProrating,
      });
      const regular = frenchInstallment(principal, rate, term);
      const partialDays = prorated.firstInstallmentDayKey
        ? dayDiff(form.startDate, prorated.firstInstallmentDayKey)
        : 0;
      return {
        firstInstallment: prorated.amount,
        firstInstallmentDayKey: prorated.firstInstallmentDayKey,
        regularInstallment: regular,
        prorated: prorated.amount !== regular,
        partialDays,
      };
    } catch {
      return null;
    }
  }, [form.principal, form.initialRate, form.termMonths, form.paymentDay, form.startDate, form.hasProrating]);

  const getTitle = () => {
    if (!form.isEditing) return t('finance.add_loan');
    if (isReadOnly) return t('finance.shared_loan');
    return t('finance.edit_loan');
  };

  const showDelete = form.isEditing && form.isOwned;

  // ── Inline category creation ──────────────────────────────────────
  const categoryForm = useCategoryForm();
  const [categoryExtraOptions, setCategoryExtraOptions] = useState<
    { value: Id<'finance_categories'>; label: string; depth: number }[]
  >([]);
  const categoryOptions = useMemo(
    () =>
      (categories ?? []).map((cat) => ({
        value: cat.id as Id<'finance_categories'>,
        label: cat.name,
        depth: cat.depth ?? 0,
        leadingDotColor: cat.color,
      })),
    [categories],
  );
  const mergedCategoryOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const o of categoryOptions) seen.add(String(o.value));
    const extras = categoryExtraOptions.filter((o) => !seen.has(String(o.value)));
    return [...categoryOptions, ...extras];
  }, [categoryOptions, categoryExtraOptions]);
  const catParentOptions = useMemo(
    () => (categories ?? []).map((c) => ({ id: c.id, name: c.name, depth: c.depth, color: c.color })),
    [categories],
  );
  const selectedCategoryLabel = useMemo(() => {
    if (!form.categoryId) return null;
    const found = mergedCategoryOptions.find((o) => o.value === (form.categoryId as any));
    return found?.label ?? null;
  }, [mergedCategoryOptions, form.categoryId]);

  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const categoryJustSavedRef = useRef(false);

  const handleAddNewCategory = useCallback(() => {
    setShowCategoryPicker(false);
    requestAnimationFrame(() => setShowCategoryForm(true));
  }, []);

  const handleCategoryFormClose = useCallback(() => {
    setShowCategoryForm(false);
    if (!categoryJustSavedRef.current) {
      setShowCategoryPicker(true);
    }
    categoryJustSavedRef.current = false;
  }, []);

  const handleCategorySaved = useCallback(
    (item: { id: string; name: string }) => {
      categoryJustSavedRef.current = true;
      setCategoryExtraOptions((prev) => [...prev, { value: item.id as Id<'finance_categories'>, label: item.name, depth: 0 }]);
      form.setCategoryId(item.id as any);
      setShowCategoryForm(false);
    },
    [form],
  );

  // ── Inline account creation ──────────────────────────────────────
  const accountForm = useAccountForm();
  const [accountExtraOptions, setAccountExtraOptions] = useState<
    { value: Id<'finance_accounts'>; label: string }[]
  >([]);
  const accountOptions = useMemo(
    () =>
      (accounts ?? []).map((a) => ({ value: a.id as Id<'finance_accounts'>, label: a.name, rightLabel: formatFinanceAmount(a.currentBalance) })),
    [accounts],
  );
  const mergedAccountOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const o of accountOptions) seen.add(String(o.value));
    const extras = accountExtraOptions.filter((o) => !seen.has(String(o.value)));
    return [...accountOptions, ...extras];
  }, [accountOptions, accountExtraOptions]);
  const selectedAccountLabel = useMemo(() => {
    if (!form.accountId) return null;
    const found = mergedAccountOptions.find((o) => o.value === (form.accountId as any));
    return found?.label ?? null;
  }, [mergedAccountOptions, form.accountId]);

  const [showAccountPicker, setShowAccountPicker] = useState(false);
  const [showAccountForm, setShowAccountForm] = useState(false);
  const accountJustSavedRef = useRef(false);

  const handleAddNewAccount = useCallback(() => {
    setShowAccountPicker(false);
    requestAnimationFrame(() => setShowAccountForm(true));
  }, []);

  const handleAccountFormClose = useCallback(() => {
    setShowAccountForm(false);
    if (!accountJustSavedRef.current) setShowAccountPicker(true);
    accountJustSavedRef.current = false;
  }, []);

  const handleAccountSaved = useCallback(
    (item: { id: Id<'finance_accounts'>; name: string }) => {
      accountJustSavedRef.current = true;
      setAccountExtraOptions((prev) => [...prev, { value: item.id, label: item.name }]);
      form.setAccountId(item.id as any);
      setShowAccountForm(false);
    },
    [form],
  );

  // Conditional fields per rate type (see §4.2 of the plan).
  // - mixedFixedMonths: only when rateType === 'mixed'.
  // - First-installment override: only when there's a proration
  //   (startDate doesn't align with paymentDay). The field defaults
  //   to the engine's TIN/365 × days estimate and is user-editable
  //   for cases like value-date lag.
  const showMixedMonths = form.rateType === 'mixed';
  const showProratedPreview = preview?.prorated === true || form.hasProrating;

  // The override input's displayed value:
  //   - When the user has typed (overrideTouched): the form's value.
  //   - When the user hasn't typed:
  //       - On edit with a stored override: the form's value.
  //       - Otherwise: the engine's TIN/365 × days estimate (as a
  //         friendly default the user can override).
  const overrideDisplayValue = overrideTouched
    ? form.firstInstallmentOverride
    : form.firstInstallmentOverride ||
      (preview && showProratedPreview ? String(preview.firstInstallment) : '');

  const handleOverrideChange = (text: string) => {
    setOverrideTouched(true);
    form.setFirstInstallmentOverride(text);
  };

  const handleOverrideReset = () => {
    setOverrideTouched(false);
    form.setFirstInstallmentOverride('');
  };

  const showResetButton =
    overrideTouched || (form.firstInstallmentOverride !== '' && form.isEditing);
  // `hasStoredOverride` is the form's truth at the moment the modal
  // rendered: did the form have a non-empty override before the
  // user touched anything? `overrideTouched` is intentionally
  // excluded — once the user types, the helper switches to the
  // "you're editing" variant. Until then, the helper mirrors the
  // stored value to avoid the user thinking the engine's default
  // is their saved amount.
  const hasStoredOverride =
    form.firstInstallmentOverride !== '' && form.isEditing;

  // ── UI constants: cuota highlight ──────────────────────────────────
  // Colors via `bg-primary-container border-primary` classNames on the
  // View itself (the bridge var already falls back to primarySoft when
  // primaryContainer is undefined); radius/shadows stay structural here.
  const cuotaStyle = useMemo<ViewStyle>(
    () => ({
      borderRadius: tokens.radius.lg,
      padding: 20,
      borderLeftWidth: 4,
      alignItems: 'center',
      gap: 4,
      marginVertical: 12,
      ...tokens.shadows.md,
    }),
    [tokens.radius.lg, tokens.shadows.md],
  );

  return (
    <>
      <Sheet
        visible={visible}
        onClose={() => {
          form.resetForm();
          onClose();
        }}
        mode="edit"
        title={getTitle()}
        error={form.error ?? null}
        footerActions={{
          ...(isReadOnly
            ? {}
            : {
                save: {
                  onPress: () => void form.handleSubmit().then((ok) => ok && onClose()),
                  label: form.isEditing ? t('common.save') : t('common.create'),
                  disabled: form.isSubmitting,
                },
              }),
          ...(showDelete
            ? {
                destructive: {
                  onPress: () => {
                    showConfirm({
                      title: t('finance.delete_loan_title'),
                      message: t('finance.delete_loan_confirm'),
                      confirmLabel: t('finance.delete_loan_action'),
                      destructive: true,
                      onConfirm: async () => {
                        const ok = await form.handleDelete();
                        if (ok) onClose();
                      },
                    });
                  },
                  label: form.isDeleting ? t('common.loading') : t('finance.delete_loan_action'),
                  disabled: form.isDeleting,
                },
              }
            : {}),
        }}
      >
        {/* FA2 (proposal §7.5): sectioned form — Básico / Interés /
            Fechas. Narrow viewports: the first section starts
            open and the rest collapsed (progressive disclosure);
            desktop / large-font mode show every section as a
            labeled group. */}
        <FormSection
          id="basico"
          label={t('finance.form_section_basico')}
          open={openSections.basico}
          onToggle={toggleSection}
        >
          <SheetSection label={t('finance.loan_name')}>
            <Input
              value={form.name}
              onChangeText={form.setName}
              placeholder={t('finance.loan_name')}
              editable={!isReadOnly}
            />
          </SheetSection>

          <SheetSection label={t('finance.principal')} topGap={12}>
            <Input
              value={formatNumberInput(form.principal)}
              onChangeText={(text) => {
                const locale = getLocale();
                const cleaned = text.replace(/[^0-9.,]/g, '');
                const normalized =
                  locale === 'es'
                    ? cleaned.replace(/\./g, '').replace(',', '.')
                    : cleaned.replace(/,/g, '');
                form.setPrincipal(normalized);
                setPreviewTouched(true);
              }}
              placeholder="0"
              keyboardType="decimal-pad"
              editable={!isReadOnly}
              rightAddon="€"
            />
          </SheetSection>

          {accounts && accounts.length > 0 ? (
            <SheetSection label={t('finance.account')} topGap={12}>
              <EntityPickerField
                selectedLabel={selectedAccountLabel}
                placeholder={t('finance.select_account')}
                onPress={() => setShowAccountPicker(true)}
                onClear={() => form.setAccountId(undefined as any)}
              />
            </SheetSection>
          ) : null}

          <SheetSection label={t('finance.category')} topGap={12}>
            <EntityPickerField
              selectedLabel={selectedCategoryLabel}
              placeholder={t('finance.select_category')}
              onPress={() => setShowCategoryPicker(true)}
              onClear={() => form.setCategoryId(undefined as any)}
            />
          </SheetSection>
        </FormSection>

        <FormSection
          id="interes"
          label={t('finance.form_section_interest')}
          open={openSections.interes}
          onToggle={toggleSection}
          topGap={16}
        >
          <SheetSection label={t('finance.loan_type')}>
            <ChipGroup<UseLoanFormReturn['rateType']>
              options={RATE_TYPE_OPTIONS}
              value={form.rateType}
              onChange={(value) => form.setRateType(value)}
              selectedTint={colors.actionEdit}
            />
          </SheetSection>

          {showMixedMonths ? (
            <SheetSection label={t('finance.loan_mixed_fixed_months')} topGap={12}>
              <Input
                value={form.mixedFixedMonths}
                onChangeText={form.setMixedFixedMonths}
                placeholder="0"
                keyboardType="number-pad"
                editable={!isReadOnly}
              />
            </SheetSection>
          ) : null}

          <SheetSection label={t('finance.loan_interest_rate')} topGap={12}>
            <Input
              value={form.initialRate}
              onChangeText={(text) => {
                form.setInitialRate(text);
                setPreviewTouched(true);
              }}
              placeholder="0"
              keyboardType="decimal-pad"
              editable={!isReadOnly}
              rightAddon="%"
            />
          </SheetSection>

          <SheetSection topGap={12}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Body style={{ fontWeight: '600' }}>
                  {t('finance.loan_has_prorrating')}
                </Body>
              </View>
              <Switch
                value={form.hasProrating}
                onValueChange={(v) => {
                  form.setHasProrating(v);
                  setPreviewTouched(true);
                }}
                disabled={isReadOnly}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor={form.hasProrating ? colors.primary : colors.text}
              />
            </View>
          </SheetSection>

          {/* Live preview of the engine output. */}
          <View style={{ gap: 12 }}>
            {preview && (previewTouched || !form.isEditing) ? (
              <View className="bg-primary-container border-primary" style={cuotaStyle}>
                <Body color="primary" style={{ fontWeight: '600' }}>
                  {t('finance.loan_current_installment')}
                </Body>
                <Body style={{ fontWeight: '800', fontSize: 22 }}>
                  {formatCurrency(preview.regularInstallment)}
                </Body>
              </View>
            ) : null}
            {form.isEditing && !previewTouched && initialInstallment !== undefined ? (
              <View className="bg-primary-container border-primary" style={cuotaStyle}>
                <Body color="primary" style={{ fontWeight: '600' }}>
                  {t('finance.loan_current_installment')}
                </Body>
                <Body style={{ fontWeight: '800', fontSize: 22 }}>
                  {formatCurrency(initialInstallment)}
                </Body>
              </View>
            ) : null}

            {/* Read-only "Resumen" — only when editing a loan that
                has payment history. The block surfaces how much
                has been paid (and how much of that was interest)
                so the user understands the loan's state before
                saving. Hidden in create mode and when the caller
                didn't supply `summary` (e.g. the planning-tab
                list, which doesn't fetch the breakdown). */}
            {form.isEditing && summary ? (
              <SheetSection label={t('finance.loan_edit_summary')}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <Body style={{ opacity: 0.85 }}>
                    {t('finance.loan_total_paid')}
                  </Body>
                  <Body style={{ fontWeight: '600' }}>
                    {formatCurrency(summary.totalPaid)}
                  </Body>
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <Body style={{ opacity: 0.85 }}>
                    {t('finance.loan_interest_paid')}
                  </Body>
                  <Body style={{ fontWeight: '600' }}>
                    {formatCurrency(summary.totalInterest)}
                  </Body>
                </View>
              </SheetSection>
            ) : null}

            {showProratedPreview && preview ? (
              <View
                style={{
                  gap: 6,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <Body style={{ fontWeight: '600', opacity: 0.9 }}>
                    {t('finance.loan_first_installment_label')}
                  </Body>
                  {showResetButton ? (
                    <Pressable
                      onPress={handleOverrideReset}
                      accessibilityRole="button"
                      accessibilityLabel={t('finance.loan_first_installment_reset')}
                      hitSlop={8}
                    >
                      <Caption color="primary" style={{ fontWeight: '600' }}>
                        {t('finance.loan_first_installment_reset')}
                      </Caption>
                    </Pressable>
                  ) : null}
                </View>
                <Input
                  value={formatNumberInput(overrideDisplayValue)}
                  onChangeText={(text) => {
                    const locale = getLocale();
                    const cleaned = text.replace(/[^0-9.,]/g, '');
                    const normalized =
                      locale === 'es'
                        ? cleaned.replace(/\./g, '').replace(',', '.')
                        : cleaned.replace(/,/g, '');
                    handleOverrideChange(normalized);
                  }}
                  placeholder={String(preview.firstInstallment.toFixed(2))}
                  keyboardType="decimal-pad"
                  editable={!isReadOnly}
                  rightAddon="€"
                />
                <Caption color="subtext">
                  {hasStoredOverride
                    ? t('finance.loan_first_installment_helper_saved', {
                        days: preview.partialDays,
                        engineAmount: formatCurrency(preview.firstInstallment),
                      })
                    : t('finance.loan_first_installment_helper', {
                        days: preview.partialDays,
                        amount: formatCurrency(preview.firstInstallment),
                      })}
                </Caption>
              </View>
            ) : null}
          </View>
        </FormSection>

        <FormSection
          id="fechas"
          label={t('finance.form_section_dates')}
          open={openSections.fechas}
          onToggle={toggleSection}
          topGap={16}
        >
          <SheetSection label={t('finance.start_date')}>
            <DatePickerField
              value={form.startDate}
              onChange={(value) => {
                form.setStartDate(value);
                setPreviewTouched(true);
              }}
              disabled={isReadOnly}
            />
          </SheetSection>

          <SheetSection label={t('finance.term_months')} topGap={12}>
            <Input
              value={form.termMonths}
              onChangeText={(text) => {
                form.setTermMonths(text);
                setPreviewTouched(true);
              }}
              placeholder="0"
              keyboardType="number-pad"
              editable={!isReadOnly}
            />
          </SheetSection>

          <SheetSection label={t('finance.loan_payment_day')} topGap={12}>
            <DayOfMonthPicker
              value={Number.parseInt(form.paymentDay, 10) || 0}
              onChange={(value) => {
                form.setPaymentDay(String(value));
                setPreviewTouched(true);
              }}
              title={t('finance.loan_payment_day')}
              lastDayLabel={t('finance.payment_day_last')}
              placeholder={t('finance.loan_payment_day_select')}
              cancelLabel={t('common.cancel')}
              disabled={isReadOnly}
            />
          </SheetSection>

          <SheetSection topGap={12}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Body style={{ fontWeight: '600' }}>
                  {t('finance.loan_charge_last_business_day')}
                </Body>
                <Caption color="subtext">
                  {t('finance.loan_charge_last_business_day_hint')}
                </Caption>
              </View>
              <Switch
                value={form.weekendRule === 'previous'}
                onValueChange={(v) => form.setWeekendRule(v ? 'previous' : 'none')}
                disabled={isReadOnly}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor={form.weekendRule === 'previous' ? colors.primary : colors.text}
              />
            </View>
          </SheetSection>

          {/* Starts-next-month toggle: only on create, hidden when
              hasProrating is on (mutually exclusive). */}
          {!form.isEditing && !form.hasProrating ? (
            <SheetSection topGap={12}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Body style={{ fontWeight: '600' }}>
                    {t('finance.loan_starts_next_month')}
                  </Body>
                </View>
                <Switch
                  value={form.startsNextMonth}
                  onValueChange={(v) => form.setStartsNextMonth(v)}
                  disabled={isReadOnly}
                  trackColor={{ false: colors.border, true: colors.primary }}
                  thumbColor={form.startsNextMonth ? colors.primary : colors.text}
                />
              </View>
              {preview?.partialDays === 0 ? (
                <Caption color="subtext">
                  {form.startsNextMonth
                    ? t('finance.loan_starts_next_month_on', { startDate: form.startDate })
                    : t('finance.loan_starts_next_month_off', { startDate: form.startDate })}
                </Caption>
              ) : null}
            </SheetSection>
          ) : null}
        </FormSection>

        <PickerSheet<Id<'finance_categories'>>
          visible={showCategoryPicker}
          searchable
          onClose={() => setShowCategoryPicker(false)}
          title={t('finance.category')}
          options={mergedCategoryOptions}
          value={form.categoryId as Id<'finance_categories'> | undefined}
          onChange={(value) => {
            form.setCategoryId(value as any);
            setShowCategoryPicker(false);
          }}
        addLabel={`+ ${t('finance.add_category')}`}
        onAddNew={handleAddNewCategory}
        />

        <PickerSheet<Id<'finance_accounts'>>
          visible={showAccountPicker}
          searchable
          onClose={() => setShowAccountPicker(false)}
          title={t('finance.account')}
          options={mergedAccountOptions}
          value={form.accountId as Id<'finance_accounts'> | undefined}
          onChange={(value) => {
            form.setAccountId(value as any);
            setShowAccountPicker(false);
          }}
          addLabel={accounts && accounts.length > 0 ? `+ ${t('finance.add_account')}` : undefined}
          onAddNew={accounts && accounts.length > 0 ? handleAddNewAccount : undefined}
        />

        <AccountFormModal
          visible={showAccountForm}
          onClose={handleAccountFormClose}
          form={accountForm}
          onSaved={handleAccountSaved}
        />

        <CategoryFormModal
          visible={showCategoryForm}
          onClose={handleCategoryFormClose}
          form={categoryForm}
          parentOptions={catParentOptions}
          onSaved={handleCategorySaved}
        />
      </Sheet>
    </>
  );
}
