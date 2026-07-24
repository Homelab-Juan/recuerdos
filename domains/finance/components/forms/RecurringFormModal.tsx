import { t } from '@/i18n';
import { Body, Button, Chip, Input } from '@/shared/ui/components';
import { Body as Text } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { useAccountForm, useCategoryForm } from '@/domains/finance/hooks';
import type { Id } from '@/convex/_generated/dataModel';
import { AccountFormModal, CategoryFormModal } from '@/domains/finance/components/forms';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import type { RecurringFrequency, UseRecurringFormReturn } from '../../hooks/useRecurringForm';
import type { CategoryPickerCategory } from '../../types/finance.types';
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup';
import { EntityPickerField } from '@/shared/ui/components/sheets/EntityPickerField';
import { FieldRow } from '@/shared/ui/components/sheets/FieldRow';
import { PickerField } from '@/shared/ui/components/sheets/PickerField';
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';

type RecurringFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseRecurringFormReturn;
  accounts?: { id: string; name: string }[];
  /**
   * Flattened category tree (depth-first). Each row may carry an
   * optional `depth` (0 = root) so the picker can indent
   * subcategories — same UX as Movimientos.
   */
  categories?: CategoryPickerCategory[];
};

const FREQUENCY_OPTIONS: { value: RecurringFrequency; label: string }[] = [
  { value: 'daily', label: t('finance.frequency_daily') },
  { value: 'weekly', label: t('finance.frequency_weekly') },
  { value: 'semiMonthly', label: t('finance.frequency_semiMonthly') },
  { value: 'monthly', label: t('finance.frequency_monthly') },
  { value: 'intervalMonths', label: t('finance.frequency_intervalMonths') },
  { value: 'yearly', label: t('finance.frequency_yearly') },
  { value: 'intervalYears', label: t('finance.frequency_intervalYears') },
];

const DAY_OF_WEEK_OPTIONS = [
  { value: '1', label: t('finance.monday') },
  { value: '2', label: t('finance.tuesday') },
  { value: '3', label: t('finance.wednesday') },
  { value: '4', label: t('finance.thursday') },
  { value: '5', label: t('finance.friday') },
  { value: '6', label: t('finance.saturday') },
  { value: '0', label: t('finance.sunday') },
];

const MONTH_OPTIONS = [
  { value: '1', label: t('finance.january') },
  { value: '2', label: t('finance.february') },
  { value: '3', label: t('finance.march') },
  { value: '4', label: t('finance.april') },
  { value: '5', label: t('finance.may') },
  { value: '6', label: t('finance.june') },
  { value: '7', label: t('finance.july') },
  { value: '8', label: t('finance.august') },
  { value: '9', label: t('finance.september') },
  { value: '10', label: t('finance.october') },
  { value: '11', label: t('finance.november') },
  { value: '12', label: t('finance.december') },
];

export function RecurringFormModal({ visible, onClose, form, accounts, categories }: RecurringFormModalProps) {
  const { showConfirm } = useConfirm();
  const { colors } = useTheme();
  const isReadOnly = (form.isEditing && !form.isOwned) || !!form.loanId;
  const accentColor = form.kind === 'income' ? colors.successSoft : colors.actionEdit;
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
    () => (categories ?? []).map((c) => ({ id: c.id, name: c.name })),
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

  const getTitle = () => {
    if (!form.isEditing) return t('finance.add_recurring');
    if (!!form.loanId) return t('finance.loan_recurring');
    if (isReadOnly) return t('finance.shared_recurring');
    return t('finance.edit_recurring');
  };

  const needsDayOfMonth = ['monthly', 'intervalMonths', 'yearly', 'intervalYears'].includes(form.frequency);
  const needsDayOfWeek = form.frequency === 'weekly';
  const needsDaysOfMonth = form.frequency === 'semiMonthly';
  const needsInterval = ['intervalMonths', 'intervalYears'].includes(form.frequency);
  const needsMonthOfYear = ['yearly', 'intervalYears'].includes(form.frequency);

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
                  variant: 'primary',
                },
              }),
          ...(showDelete
            ? {
                destructive: {
                  onPress: () => {
                    showConfirm({
                      title: t('finance.delete_recurring_title'),
                      message: t('finance.delete_recurring_confirm'),
                      confirmLabel: t('finance.delete_recurring_action'),
                      destructive: true,
                      onConfirm: async () => {
                        const ok = await form.handleDelete();
                        if (ok) onClose();
                      },
                    });
                  },
                  label: form.isDeleting ? t('common.loading') : t('finance.delete_recurring_action'),
                  disabled: form.isDeleting,
                },
              }
            : {}),
        }}
      >
        <SheetSection label={t('finance.recurring_name')}>
        <Input
          value={form.name}
          onChangeText={form.setName}
          placeholder="Alquiler"
          editable={!isReadOnly}
        />
      </SheetSection>

      <SheetSection label={t('finance.kind')}>
        <ChipGroup<UseRecurringFormReturn['kind']>
          options={[
            { value: 'expense', label: t('finance.kind_expense') },
            { value: 'income', label: t('finance.kind_income') },
          ]}
          value={form.kind}
          onChange={(value) => form.setKind(value)}
          selectedTint={accentColor}
        />
      </SheetSection>

      <SheetSection label={t('finance.amount')}>
        <Input
          value={form.amount}
          onChangeText={form.setAmount}
          placeholder="500"
          keyboardType="decimal-pad"
          editable={!isReadOnly}
        />
      </SheetSection>

      <SheetSection label={t('finance.frequency')}>
        <ChipGroup<RecurringFrequency>
          options={FREQUENCY_OPTIONS}
          value={form.frequency}
          onChange={(value) => form.setFrequency(value)}
          selectedTint={accentColor}
        />
      </SheetSection>

      {needsDayOfWeek ? (
        <SheetSection label={t('finance.day_of_week')}>
          <ChipGroup<string>
            options={DAY_OF_WEEK_OPTIONS}
            value={form.dayOfWeek}
            onChange={(value) => form.setDayOfWeek(value)}
            selectedTint={accentColor}
          />
        </SheetSection>
      ) : null}

      {needsDaysOfMonth ? (
        <SheetSection label={t('finance.days_of_month')}>
          <FieldRow>
            <Input
              value={form.daysOfMonth[0]}
              onChangeText={(v) => form.setDaysOfMonth([v, form.daysOfMonth[1]])}
              placeholder="1-31"
              keyboardType="number-pad"
              editable={!isReadOnly}
            />
            <Input
              value={form.daysOfMonth[1]}
              onChangeText={(v) => form.setDaysOfMonth([form.daysOfMonth[0], v])}
              placeholder="1-31"
              keyboardType="number-pad"
              editable={!isReadOnly}
            />
          </FieldRow>
        </SheetSection>
      ) : null}

      {needsDayOfMonth ? (
        <SheetSection label={t('finance.day_of_month')}>
          <FieldRow>
            <Input
              value={form.isLastDay ? '' : form.dayOfMonth === '0' ? '' : form.dayOfMonth}
              onChangeText={(v) => {
                form.setIsLastDay(false);
                form.setDayOfMonth(v);
              }}
              placeholder="1-31"
              keyboardType="number-pad"
              editable={!isReadOnly && !form.isLastDay}
            />
            <View style={{ justifyContent: 'center' }}>
              <Chip
                selected={form.isLastDay}
                selectedBackgroundColor={accentColor}
                onPress={() => {
                  if (isReadOnly) return;
                  if (form.isLastDay) {
                    form.setIsLastDay(false);
                    form.setDayOfMonth('1');
                  } else {
                    form.setIsLastDay(true);
                    form.setDayOfMonth('0');
                  }
                }}
              >
                <Text style={{ color: colors.text, fontWeight: '600' }}>{t('finance.last_day')}</Text>
              </Chip>
            </View>
          </FieldRow>
        </SheetSection>
      ) : null}

      {needsInterval ? (
        <SheetSection label={t('finance.interval')}>
          <Input
            value={form.interval}
            onChangeText={form.setInterval}
            placeholder="2"
            keyboardType="number-pad"
            editable={!isReadOnly}
          />
        </SheetSection>
      ) : null}

      {needsMonthOfYear ? (
        <SheetSection label={t('finance.month_of_year')}>
          <ChipGroup<string>
            options={MONTH_OPTIONS}
            value={form.monthOfYear}
            onChange={(value) => form.setMonthOfYear(value)}
            selectedTint={accentColor}
          />
        </SheetSection>
      ) : null}

      {accounts && accounts.length > 0 ? (
        <SheetSection label={t('finance.account')}>
          <EntityPickerField
            selectedLabel={selectedAccountLabel}
            placeholder={t('finance.select_account')}
            onPress={() => setShowAccountPicker(true)}
            onClear={() => form.setAccountId(undefined as any)}
          />
        </SheetSection>
      ) : null}

      <SheetSection label={t('finance.category')}>
        <EntityPickerField
          selectedLabel={selectedCategoryLabel}
          placeholder={t('finance.select_category')}
          onPress={() => setShowCategoryPicker(true)}
          onClear={() => form.setCategoryId(undefined as any)}
        />
      </SheetSection>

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
