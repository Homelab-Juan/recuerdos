import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { t } from '@/i18n';
import { api, type Id } from '@/lib/convex/queries';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { EntityPickerField } from '@/shared/ui/components/sheets/EntityPickerField';
import { FieldRow } from '@/shared/ui/components/sheets/FieldRow';
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { Input } from '@/shared/ui/components/Input';
import { SHEET_FIELD_GAP } from '@/shared/ui/components/sheets/tokens';
import { View } from 'react-native';
import React from 'react';

import { useAccountForm } from '../../hooks/useAccountForm';
import { useFinanceScope } from '../../hooks/useFinanceScope';
import { useStores } from '../../hooks/useStores';
import type { FinanceCategory } from '../../types/finance.types';
import { flattenCategoryTree } from '../../utils';
import { AccountFormModal } from '../forms/AccountFormModal';

export type FiltersSheetState = {
  categoryIds: Id<'finance_categories'>[];
  accountId?: Id<'finance_accounts'>;
  storeIds: Id<'finance_stores'>[];
  dateFrom?: string;
  dateTo?: string;
  amountMin?: string;
  amountMax?: string;
};

export const EMPTY_FILTERS: FiltersSheetState = {
  categoryIds: [],
  storeIds: [],
  dateFrom: undefined,
  dateTo: undefined,
  amountMin: undefined,
  amountMax: undefined,
};

export type FiltersSheetProps = {
  visible: boolean;
  onClose: () => void;
  filters: FiltersSheetState;
  onApply: (next: FiltersSheetState) => void;
  onClear: () => void;
  resultCount?: number;
};

export function FiltersSheet({ visible, onClose, filters, onApply, onClear, resultCount }: FiltersSheetProps) {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = React.useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const accounts = useCachedQuery(api['finance/accounts'].listAccounts, scopeQueryParams);
  const categories = useCachedQuery(api['finance/categories'].listCategories, scopeQueryParams);
  const { stores } = useStores();

  // Local state mirrors the parent filter state; flushed on Apply.
  const [local, setLocal] = React.useState<FiltersSheetState>(filters);
  const [open, setOpen] = React.useState(false);
  const [showAccountPicker, setShowAccountPicker] = React.useState(false);
  const [showAccountForm, setShowAccountForm] = React.useState(false);
  const [showCategoryPicker, setShowCategoryPicker] = React.useState(false);
  const [showStorePicker, setShowStorePicker] = React.useState(false);

  // Re-sync local state when the sheet is opened (parent may have changed).
  React.useEffect(() => {
    if (visible) {
      setLocal(filters);
      setOpen(true);
    } else {
      setOpen(false);
    }
  }, [visible, filters]);

  const accountOptionBase = React.useMemo(
    () => (accounts ?? []).map((a: { id: Id<'finance_accounts'>; name: string }) => ({ value: a.id, label: a.name })),
    [accounts],
  );
  const accountForm = useAccountForm();
  const [accountExtraOptions, setAccountExtraOptions] = React.useState<
    { value: Id<'finance_accounts'>; label: string }[]
  >([]);
  React.useEffect(() => {
    if (visible) setAccountExtraOptions([]);
  }, [visible]);
  const mergedAccountOptions = React.useMemo(() => {
    const seen = new Set<string>();
    for (const o of accountOptionBase) seen.add(String(o.value));
    const extras = accountExtraOptions.filter((o) => !seen.has(String(o.value)));
    return [...accountOptionBase, ...extras];
  }, [accountOptionBase, accountExtraOptions]);
  const selectedAccountLabel = React.useMemo(() => {
    if (!local.accountId) return null;
    const found = mergedAccountOptions.find((o) => o.value === local.accountId);
    return found?.label ?? null;
  }, [mergedAccountOptions, local.accountId]);
  const accountJustSavedRef = React.useRef(false);

  const handleAddNewAccount = React.useCallback(() => {
    setShowAccountPicker(false);
    requestAnimationFrame(() => setShowAccountForm(true));
  }, []);

  const handleAccountFormClose = React.useCallback(() => {
    setShowAccountForm(false);
    if (!accountJustSavedRef.current) setShowAccountPicker(true);
    accountJustSavedRef.current = false;
  }, []);

  const handleAccountSaved = React.useCallback(
    (item: { id: Id<'finance_accounts'>; name: string }) => {
      accountJustSavedRef.current = true;
      setAccountExtraOptions((prev) => [...prev, { value: item.id, label: item.name }]);
      setLocal((prev) => ({ ...prev, accountId: item.id }));
      setShowAccountForm(false);
    },
    [],
  );

  const categoryOptions = React.useMemo(
    () =>
      flattenCategoryTree((categories ?? []) as FinanceCategory[]).map((c) => ({
        value: c.id,
        label: c.name,
        depth: c.depth,
        leadingDotColor: c.color,
      })),
    [categories],
  );

  const storeOptions = React.useMemo(
    () =>
      stores.map((s: { id: string; name: string }) => ({
        value: s.id as Id<'finance_stores'>,
        label: s.name,
      })),
    [stores],
  );

  const selectedCategoryLabel = React.useMemo(() => {
    if (local.categoryIds.length === 0) return null;
    if (local.categoryIds.length === 1) {
      const found = categoryOptions.find((o) => o.value === local.categoryIds[0]);
      return found?.label ?? null;
    }
    return t('finance.filter_n_selected', { count: local.categoryIds.length });
  }, [local.categoryIds, categoryOptions]);

  const selectedStoreLabel = React.useMemo(() => {
    if (local.storeIds.length === 0) return null;
    if (local.storeIds.length === 1) {
      const found = storeOptions.find((o) => o.value === local.storeIds[0]);
      return found?.label ?? null;
    }
    return t('finance.filter_n_selected', { count: local.storeIds.length });
  }, [local.storeIds, storeOptions]);

  // Resolve descendants: if a parent category is selected, expand to include
  // all its leaves. This is a UI helper so the filter naturally captures
  // "all subcategories" without forcing the user to multi-select each.
  const includeDescendantIds = React.useCallback(
    (selectedIds: Id<'finance_categories'>[]): Id<'finance_categories'>[] => {
      if (!categories || selectedIds.length === 0) return selectedIds;
      const childByParent = new Map<Id<'finance_categories'>, Id<'finance_categories'>[]>();
      for (const c of categories as FinanceCategory[]) {
        for (const parentId of c.parentIds ?? []) {
          const list = childByParent.get(parentId) ?? [];
          list.push(c.id);
          childByParent.set(parentId, list);
        }
      }
      const out = new Set<Id<'finance_categories'>>(selectedIds);
      const queue = [...selectedIds];
      while (queue.length > 0) {
        const current = queue.shift()!;
        const children = childByParent.get(current);
        if (!children) continue;
        for (const child of children) {
          if (!out.has(child)) {
            out.add(child);
            queue.push(child);
          }
        }
      }
      return Array.from(out);
    },
    [categories],
  );

  const activeCount = React.useMemo(() => {
    let count = 0;
    if (local.categoryIds.length > 0) count += 1;
    if (local.accountId) count += 1;
    if (local.storeIds.length > 0) count += 1;
    if (local.dateFrom || local.dateTo) count += 1;
    if (local.amountMin || local.amountMax) count += 1;
    return count;
  }, [local]);

  const applyLabel = React.useMemo(() => {
    if (resultCount === undefined) return t('common.apply');
    if (resultCount === 1) return t('finance.filter_view_results_one');
    // No interpolation in t(); concatenate manually.
    return `${resultCount} ${t('finance.transactions_count_suffix')}`;
  }, [resultCount]);

  const handleApply = () => {
    onApply(local);
    onClose();
  };

  const handleClear = () => {
    setLocal(EMPTY_FILTERS);
    onClear();
  };

  if (!open) return null;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        mode="filter"
        title={t('finance.filter_title')}
        sheetPosition="bottom"
        footerActions={{
          primary: { label: applyLabel, onPress: handleApply, disabled: false },
          secondary: { label: t('finance.filter_clear_all'), onPress: handleClear, disabled: activeCount === 0 },
        }}
      >
        {/*
          NOTE: "Categoría" is multi-select with OR semantics; selected
          categories automatically include their descendants (BFS over
          parentIds) so picking a parent matches its subcategories. This
          is intentionally DIFFERENT from CategoryFormModal's single-select
          parent-picker, which assigns one parent to a category. Don't merge
          these two multi/single decisions.
        */}
        <SheetSection label={t('finance.filter_category')}>
          <EntityPickerField
            selectedLabel={selectedCategoryLabel}
            placeholder={t('finance.filter_all_categories')}
            onPress={() => setShowCategoryPicker(true)}
            onClear={() => setLocal((prev) => ({ ...prev, categoryIds: [] }))}
          />
        </SheetSection>

        <SheetSection label={t('finance.filter_account')}>
          <EntityPickerField
            selectedLabel={selectedAccountLabel}
            placeholder={t('finance.filter_all_accounts')}
            onPress={() => setShowAccountPicker(true)}
            onClear={() => setLocal((prev) => ({ ...prev, accountId: undefined }))}
          />
        </SheetSection>

        <SheetSection label={t('finance.filter_store')}>
          <EntityPickerField
            selectedLabel={selectedStoreLabel}
            placeholder={t('finance.filter_all_stores')}
            onPress={() => setShowStorePicker(true)}
            onClear={() => setLocal((prev) => ({ ...prev, storeIds: [] }))}
          />
        </SheetSection>

        <SheetSection label={t('finance.filter_date_range')}>
          <View style={{ flexDirection: 'row', gap: SHEET_FIELD_GAP + 2 }}>
            <View style={{ flex: 1 }}>
              <DatePickerField
                placeholder={t('finance.filter_min')}
                value={local.dateFrom}
                onChange={(dayKey) => setLocal((prev) => ({ ...prev, dateFrom: dayKey }))}
              />
            </View>
            <View style={{ flex: 1 }}>
              <DatePickerField
                placeholder={t('finance.filter_max')}
                value={local.dateTo}
                onChange={(dayKey) => setLocal((prev) => ({ ...prev, dateTo: dayKey }))}
              />
            </View>
          </View>
        </SheetSection>

        <SheetSection label={t('finance.filter_amount_range')}>
          <FieldRow>
            <Input
              label={t('finance.filter_min')}
              value={local.amountMin ?? ''}
              onChangeText={(text) => setLocal((prev) => ({ ...prev, amountMin: text }))}
              placeholder="0"
              keyboardType="decimal-pad"
            />
            <Input
              label={t('finance.filter_max')}
              value={local.amountMax ?? ''}
              onChangeText={(text) => setLocal((prev) => ({ ...prev, amountMax: text }))}
              placeholder="0"
              keyboardType="decimal-pad"
            />
          </FieldRow>
        </SheetSection>

        <PickerSheet<Id<'finance_categories'>>
          visible={showCategoryPicker}
          searchable
          onClose={() => setShowCategoryPicker(false)}
          title={t('finance.filter_category')}
          options={categoryOptions}
          multiValue={local.categoryIds}
          onMultiChange={(values) => setLocal((prev) => ({ ...prev, categoryIds: values }))}
          includeDescendantIds={includeDescendantIds}
        />

        <PickerSheet<Id<'finance_stores'>>
          visible={showStorePicker}
          searchable
          onClose={() => setShowStorePicker(false)}
          title={t('finance.filter_store')}
          options={storeOptions}
          multiValue={local.storeIds}
          onMultiChange={(values) => setLocal((prev) => ({ ...prev, storeIds: values }))}
        />

        <PickerSheet<Id<'finance_accounts'>>
          visible={showAccountPicker}
          searchable
          onClose={() => setShowAccountPicker(false)}
          title={t('finance.account')}
          options={mergedAccountOptions}
          value={local.accountId}
          onChange={(value) => setLocal((prev) => ({ ...prev, accountId: value }))}
          addLabel={`+ ${t('finance.add_account')}`}
          onAddNew={handleAddNewAccount}
        />

        <AccountFormModal
          visible={showAccountForm}
          onClose={handleAccountFormClose}
          form={accountForm}
          onSaved={handleAccountSaved}
        />
      </Sheet>
    </>
  );
}
