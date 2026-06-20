import { useCachedQuery } from '@/hooks/useCachedQuery';
import { t } from '@/i18n';
import { api, type Id } from '@/lib/convex/queries';
import { ChipGroup } from '@/ui/components/sheets/ChipGroup';
import { DatePickerField } from '@/ui/components/sheets/DatePickerField';
import { FieldRow } from '@/ui/components/sheets/FieldRow';
import { PickerField } from '@/ui/components/sheets/PickerField';
import { Sheet } from '@/ui/components/sheets/Sheet';
import { SheetSection } from '@/ui/components/sheets/SheetSection';
import { Input } from '@/ui/components/Input';
import React from 'react';

import { useFinanceScope } from '../../hooks/useFinanceScope';
import { useStores } from '../../hooks/useStores';
import type { FinanceTransactionFilter } from '../../hooks/useFinanceScreenData';
import type { FinanceCategory } from '../../types/finance.types';

export type FiltersSheetState = {
  kind: FinanceTransactionFilter;
  categoryIds: Id<'finance_categories'>[];
  accountId?: Id<'finance_accounts'>;
  storeQuery: string;
  dateFrom?: string;
  dateTo?: string;
  amountMin?: string;
  amountMax?: string;
};

export const EMPTY_FILTERS: FiltersSheetState = {
  kind: 'all',
  categoryIds: [],
  storeQuery: '',
  dateFrom: undefined,
  dateTo: undefined,
  amountMin: undefined,
  amountMax: undefined,
};

export type FiltersSheetProps = {
  visible: boolean;
  onClose: () => void;
  /**
   * Current filter state. The sheet uses this to populate initial values
   * and to compute the active-filter count.
   */
  filters: FiltersSheetState;
  /**
   * Apply button handler. The sheet has UI only; query wiring is a follow-up.
   * The full new filter set is passed in.
   */
  onApply: (next: FiltersSheetState) => void;
  /**
   * Clear-all handler. Same signature as onApply; called when the user taps
   * "Limpiar todo".
   */
  onClear: () => void;
  /**
   * Estimated result count for the footer ("Ver N resultados"). Computed by
   * the caller (the query is a follow-up PR). When undefined, the footer
   * shows a generic "Aplicar".
   */
  resultCount?: number;
};

const KIND_OPTIONS: ReadonlyArray<{ value: FinanceTransactionFilter; label: string }> = [
  { value: 'all', label: t('finance.filter_all') },
  { value: 'expense', label: t('finance.filter_expense') },
  { value: 'income', label: t('finance.filter_income') },
  { value: 'transfer', label: t('finance.filter_transfer') },
];

export function FiltersSheet({ visible, onClose, filters, onApply, onClear, resultCount }: FiltersSheetProps) {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = React.useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const accounts = useCachedQuery(api['finance/accounts'].listAccounts, scopeQueryParams);
  const categories = useCachedQuery(api['finance/categories'].listCategories, scopeQueryParams);
  const { stores } = useStores();

  // Local state mirrors the parent filter state; flushed on Apply.
  const [local, setLocal] = React.useState<FiltersSheetState>(filters);
  const [open, setOpen] = React.useState(false);

  // Re-sync local state when the sheet is opened (parent may have changed).
  React.useEffect(() => {
    if (visible) {
      setLocal(filters);
      setOpen(true);
    } else {
      setOpen(false);
    }
  }, [visible, filters]);

  const accountOptions = React.useMemo(
    () => (accounts ?? []).map((a: { id: Id<'finance_accounts'>; name: string }) => ({ value: a.id, label: a.name })),
    [accounts],
  );

  const categoryOptions = React.useMemo(
    () =>
      (categories ?? []).map((c: FinanceCategory) => ({ value: c.id, label: c.name })),
    [categories],
  );

  const storeOptions = React.useMemo(
    () =>
      stores.map((s: { id: string; name: string }) => ({ value: s.id, label: s.name })),
    [stores],
  );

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
    if (local.kind && local.kind !== 'all') count += 1;
    if (local.categoryIds.length > 0) count += 1;
    if (local.accountId) count += 1;
    if (local.storeQuery.trim().length > 0) count += 1;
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
      <SheetSection label={t('finance.filter_type')}>
        {/*
          NOTE: "Tipo" is a fixed 4-item option set, so per the plan's Q4
          clarification it is a ChipGroup, NOT a PickerField dropdown. The
          chip group is always visible inline.
        */}
        <ChipGroup<FinanceTransactionFilter>
          options={[...KIND_OPTIONS]}
          value={local.kind}
          onChange={(value) => setLocal((prev) => ({ ...prev, kind: value }))}
        />
      </SheetSection>

      {/*
        NOTE: "Categoría" is multi-select with OR semantics; selected
        categories automatically include their descendants (BFS over
        parentIds) so picking a parent matches its subcategories. This
        is intentionally DIFFERENT from CategoryFormModal's single-select
        parent-picker, which assigns one parent to a category. Don't merge
        these two multi/single decisions.
      */}
      <SheetSection label={t('finance.filter_category')}>
        <PickerField<Id<'finance_categories'>>
          label={t('finance.filter_category')}
          options={categoryOptions}
          multiValue={local.categoryIds}
          onMultiChange={(values) => setLocal((prev) => ({ ...prev, categoryIds: values }))}
          placeholder={t('finance.filter_all_categories')}
          emptyLabel={t('finance.filter_no_categories')}
          includeDescendantIds={includeDescendantIds}
        />
      </SheetSection>

      <SheetSection label={t('finance.filter_account')}>
        <PickerField<Id<'finance_accounts'>>
          label={t('finance.filter_account')}
          options={accountOptions}
          value={local.accountId}
          onChange={(value) => setLocal((prev) => ({ ...prev, accountId: value as Id<'finance_accounts'> | undefined }))}
          placeholder={t('finance.filter_all_accounts')}
          emptyLabel={t('finance.filter_no_accounts')}
        />
      </SheetSection>

      <SheetSection label={t('finance.filter_store')}>
        <Input
          value={local.storeQuery}
          onChangeText={(text) => setLocal((prev) => ({ ...prev, storeQuery: text }))}
          placeholder={t('finance.filter_store_placeholder')}
          autoCorrect={false}
          autoCapitalize="none"
        />
        {storeOptions.length > 0 ? (
          <ChipGroup<string>
            options={storeOptions}
            value={undefined}
            onChange={(value) => setLocal((prev) => ({ ...prev, storeQuery: prev.storeQuery ? `${prev.storeQuery}, ${value}` : String(value) }))}
            emptyLabel={t('finance.filter_no_stores')}
          />
        ) : null}
      </SheetSection>

      <SheetSection label={t('finance.filter_date_range')}>
        <FieldRow>
          <DatePickerField
            label={t('finance.filter_min')}
            value={local.dateFrom}
            onChange={(dayKey) => setLocal((prev) => ({ ...prev, dateFrom: dayKey }))}
          />
          <DatePickerField
            label={t('finance.filter_max')}
            value={local.dateTo}
            onChange={(dayKey) => setLocal((prev) => ({ ...prev, dateTo: dayKey }))}
          />
        </FieldRow>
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
    </Sheet>
  );
}
