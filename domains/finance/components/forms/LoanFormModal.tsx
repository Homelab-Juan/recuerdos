import { getLocale, t } from '@/i18n';
import { Body, Input, Caption } from '@/shared/ui/components';
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { PickerField } from '@/shared/ui/components/sheets/PickerField';
import { EntityPickerField } from '@/shared/ui/components/sheets/EntityPickerField';
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { useTheme } from '@/shared/ui/theme';
import { useViewer } from '@/shared/hooks/useViewer';
import { useAccountForm, useCategoryForm } from '@/domains/finance/hooks';
import type { Id } from '@/convex/_generated/dataModel';
import { AccountFormModal, CategoryFormModal } from '@/domains/finance/components/forms';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Switch, View, type TextStyle, type ViewStyle } from 'react-native';

import type { CategoryPickerCategory } from '../../types/finance.types';

import { dayDiff } from '../../../../convex/shared/dateUtils';
import { frenchInstallment, proratedFirstInstallment } from '../../../../convex/finance/loanMath';
import type { UseLoanFormReturn } from '../../hooks/useLoanForm';

type LoanFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseLoanFormReturn;
  accounts?: { id: string; name: string }[];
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
  const viewer = useViewer();
  const categoryForm = useCategoryForm(viewer?._id ?? null);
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
    () => (categories ?? []).map((c) => ({ id: c.id, name: c.name })),
    [categories],
  );
  const selectedCategoryLabel = useMemo(() => {
    if (!form.categoryId) return null;
    const found = mergedCategoryOptions.find((o) => o.value === form.categoryId);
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
    (item: { id: Id<'finance_categories'>; name: string }) => {
      categoryJustSavedRef.current = true;
      setCategoryExtraOptions((prev) => [...prev, { value: item.id, label: item.name, depth: 0 }]);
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
      (accounts ?? []).map((a) => ({ value: a.id as Id<'finance_accounts'>, label: a.name })),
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
    const found = mergedAccountOptions.find((o) => o.value === form.accountId);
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

  // ── UI constants: label style, card group, cuota highlight ─────────
  const labelStyle = useMemo<TextStyle>(
    () => ({
      fontSize: 14,
      fontWeight: '700',
      color: colors.text,
      letterSpacing: 0.8,
      textTransform: 'uppercase',
    }),
    [colors.text],
  );

  const cardStyle = useMemo<ViewStyle>(
    () => ({
      backgroundColor: colors.cardAlt,
      borderRadius: tokens.radius.md,
      padding: 16,
      gap: 16,
      ...tokens.shadows.sm,
    }),
    [colors.cardAlt, tokens.radius.md, tokens.shadows.sm],
  );

  const cuotaStyle = useMemo<ViewStyle>(
    () => ({
      backgroundColor: colors.primaryContainer ?? colors.primarySoft,
      borderRadius: tokens.radius.lg,
      padding: 20,
      borderLeftWidth: 4,
      borderLeftColor: colors.primary,
      alignItems: 'center',
      gap: 4,
      marginVertical: 12,
      ...tokens.shadows.md,
    }),
    [colors.primaryContainer, colors.primarySoft, tokens.radius.lg, colors.primary, tokens.shadows.md],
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
          cancel: { onPress: onClose },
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
                  onPress: () => void form.handleDelete().then((ok) => ok && onClose()),
                  label: form.isDeleting ? t('common.loading') : t('finance.delete_loan_action'),
                  disabled: form.isDeleting,
                },
              }
            : {}),
        }}
      >
        {/* Import-mode toggle: only available on create, never on edit. */}
        {!form.isEditing ? (
          <View style={cardStyle}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Body style={{ fontWeight: '600' }}>
                  {t('finance.loan_import_toggle')}
                </Body>
              </View>
              <Switch
                value={form.isImport}
                onValueChange={(v) => form.setIsImport(v)}
                disabled={isReadOnly}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor={form.isImport ? colors.primary : colors.text}
              />
            </View>
            {form.isImport ? (
              <Caption color="subtext">
                {t('finance.loan_import_helper')}
              </Caption>
            ) : null}
          </View>
        ) : null}

        {/* Starts-next-month toggle: only on create, hidden when
            hasProrating is on (mutually exclusive). */}
        {!form.isEditing && !form.hasProrating ? (
          <View style={cardStyle}>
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
          </View>
        ) : null}

        <View style={cardStyle}>
          <SheetSection label={t('finance.loan_name')} labelStyle={labelStyle}>
            <Input
              value={form.name}
              onChangeText={form.setName}
              placeholder={t('finance.loan_name')}
              editable={!isReadOnly}
            />
          </SheetSection>

          <SheetSection
            label={form.isImport ? t('finance.loan_original_principal') : t('finance.principal')}
            labelStyle={labelStyle}
          >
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
              placeholder="10000"
              keyboardType="decimal-pad"
              editable={!isReadOnly}
              rightAddon="€"
            />
          </SheetSection>

          {/* Import-mode: current outstanding balance + installments paid */}
          {form.isImport ? (
            <>
              <SheetSection label={t('finance.loan_import_remaining_principal')} labelStyle={labelStyle}>
                <Input
                  value={formatNumberInput(form.remainingPrincipalImport)}
                  onChangeText={(text) => {
                    const locale = getLocale();
                    const cleaned = text.replace(/[^0-9.,]/g, '');
                    const normalized =
                      locale === 'es'
                        ? cleaned.replace(/\./g, '').replace(',', '.')
                        : cleaned.replace(/,/g, '');
                    form.setRemainingPrincipalImport(normalized);
                  }}
                  placeholder="8000"
                  keyboardType="decimal-pad"
                  editable={!isReadOnly}
                  rightAddon="€"
                />
              </SheetSection>

              <SheetSection label={t('finance.loan_installments_paid')} labelStyle={labelStyle}>
                <Input
                  value={form.installmentsAlreadyPaid}
                  onChangeText={form.setInstallmentsAlreadyPaid}
                  placeholder="24"
                  keyboardType="number-pad"
                  editable={!isReadOnly}
                />
                <Caption color="subtext">
                  {t('finance.loan_installments_paid_helper')}
                </Caption>
              </SheetSection>
            </>
          ) : null}

          <SheetSection label={t('finance.loan_interest_rate')} labelStyle={labelStyle}>
            <Input
              value={form.initialRate}
              onChangeText={(text) => {
                form.setInitialRate(text);
                setPreviewTouched(true);
              }}
              placeholder="5"
              keyboardType="decimal-pad"
              editable={!isReadOnly}
              rightAddon="%"
            />
          </SheetSection>

          <SheetSection label={t('finance.term_months')} labelStyle={labelStyle}>
            <Input
              value={form.termMonths}
              onChangeText={(text) => {
                form.setTermMonths(text);
                setPreviewTouched(true);
              }}
              placeholder="60"
              keyboardType="number-pad"
              editable={!isReadOnly}
            />
          </SheetSection>

          <SheetSection label={t('finance.start_date')} labelStyle={labelStyle}>
            <DatePickerField
              value={form.startDate}
              onChange={(value) => {
                form.setStartDate(value);
                setPreviewTouched(true);
              }}
              disabled={isReadOnly}
            />
          </SheetSection>

          <SheetSection label={t('finance.loan_payment_day')} labelStyle={labelStyle}>
            <Input
              value={form.paymentDay}
              onChangeText={(text) => {
                form.setPaymentDay(text);
                setPreviewTouched(true);
              }}
              placeholder="1-31"
              keyboardType="number-pad"
              editable={!isReadOnly}
            />
          </SheetSection>
        </View>

        {!form.isImport ? (
          <View style={cardStyle}>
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
          </View>
        ) : null}

        <SheetSection label={t('finance.loan_type')} labelStyle={labelStyle}>
          <ChipGroup<UseLoanFormReturn['rateType']>
            options={RATE_TYPE_OPTIONS}
            value={form.rateType}
            onChange={(value) => form.setRateType(value)}
            selectedTint={colors.actionEdit}
          />
        </SheetSection>

      {showMixedMonths ? (
        <SheetSection label={t('finance.loan_mixed_fixed_months')} labelStyle={labelStyle}>
          <Input
            value={form.mixedFixedMonths}
            onChangeText={form.setMixedFixedMonths}
            placeholder="60"
            keyboardType="number-pad"
            editable={!isReadOnly}
          />
        </SheetSection>
      ) : null}

      {accounts && accounts.length > 0 ? (
        <SheetSection label={t('finance.account')} labelStyle={labelStyle}>
          <EntityPickerField
            selectedLabel={selectedAccountLabel}
            placeholder={t('finance.select_account')}
            onPress={() => setShowAccountPicker(true)}
            onClear={() => form.setAccountId(undefined as any)}
          />
        </SheetSection>
      ) : null}

      {categories && categories.length > 0 ? (
        <SheetSection label={t('finance.category')} labelStyle={labelStyle}>
          <EntityPickerField
            selectedLabel={selectedCategoryLabel}
            placeholder={t('finance.select_category')}
            onPress={() => setShowCategoryPicker(true)}
            onClear={() => form.setCategoryId(undefined as any)}
          />
        </SheetSection>
      ) : null}

      {/* Live preview of the engine output. Hidden entirely for
          import mode — the installment preview is misleading since
          the loan has existed in the real world and the computed
          value may not match the actual current payment. */}
      {!form.isImport ? (
        <>
          {preview && (previewTouched || !form.isEditing) ? (
            <View style={cuotaStyle}>
              <Body style={{ fontWeight: '600', color: colors.primary }}>
                {t('finance.loan_current_installment')}
              </Body>
              <Body style={{ fontWeight: '800', fontSize: 22, color: colors.text }}>
                {formatCurrency(preview.regularInstallment)}
              </Body>
            </View>
          ) : null}
          {form.isEditing && !previewTouched && initialInstallment !== undefined ? (
            <View style={cuotaStyle}>
              <Body style={{ fontWeight: '600', color: colors.primary }}>
                {t('finance.loan_current_installment')}
              </Body>
              <Body style={{ fontWeight: '800', fontSize: 22, color: colors.text }}>
                {formatCurrency(initialInstallment)}
              </Body>
            </View>
          ) : null}
        </>
      ) : null}

      {/* Read-only "Resumen" — only when editing a loan that has
          payment history. The block surfaces how much has been
          paid (and how much of that was interest) so the user
          understands the loan's state before saving. Hidden in
          create mode and when the caller didn't supply `summary`
          (e.g. the planning-tab list, which doesn't fetch the
          breakdown). */}
      {form.isEditing && summary ? (
        <View
          style={{
            backgroundColor: colors.card,
            borderRadius: tokens.radius.md,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderWidth: 1,
            borderColor: colors.border,
            marginTop: -4,
            marginBottom: 10,
            gap: 4,
          }}
        >
          <Caption
            color="subtext"
            style={{ fontWeight: '600', letterSpacing: 0.4 }}
          >
            {t('finance.loan_edit_summary')}
          </Caption>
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
        </View>
      ) : null}

      {!form.isImport && showProratedPreview && preview ? (
        <View
          style={{
            marginTop: -4,
            marginBottom: 10,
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
                <Caption style={{ color: colors.primary, fontWeight: '600' }}>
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

        {/* Import-mode disclaimer about missing past interest data. */}
        {form.isImport ? (
          <View
            style={{
              backgroundColor: colors.cardAlt,
              borderRadius: tokens.radius.md,
              padding: 12,
              marginBottom: 4,
            }}
          >
            <Caption color="subtext">
              {t('finance.loan_import_past_interest_disclaimer')}
            </Caption>
          </View>
        ) : null}

        <PickerSheet<Id<'finance_categories'>>
          visible={showCategoryPicker}
          onClose={() => setShowCategoryPicker(false)}
          title={t('finance.category')}
          options={mergedCategoryOptions}
          value={form.categoryId as Id<'finance_categories'> | undefined}
          onChange={(value) => {
            form.setCategoryId(value as any);
            setShowCategoryPicker(false);
          }}
          addLabel={categories && categories.length > 0 ? `+ ${t('finance.add_category')}` : undefined}
          onAddNew={categories && categories.length > 0 ? handleAddNewCategory : undefined}
        />

        <PickerSheet<Id<'finance_accounts'>>
          visible={showAccountPicker}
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
