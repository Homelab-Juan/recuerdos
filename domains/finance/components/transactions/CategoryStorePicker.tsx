import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { EntityPickerField } from '@/shared/ui/components/sheets/EntityPickerField';
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import React from 'react';

import { useCategoryForm } from '../../hooks/useCategoryForm';
import type { UseReceiptExtractionReturn } from '../../hooks/useReceiptExtraction';
import type { UseTransactionFormReturn } from '../../hooks/useTransactionForm';
import { useStoreForm } from '../../hooks/useStoreForm';
import { ReceiptSection } from './ReceiptSection';
import { CategoryFormModal } from '../forms/CategoryFormModal';
import { StoreFormModal } from '../forms/StoreFormModal';

type CategoryStorePickerProps = {
  form: UseTransactionFormReturn;
  visible: boolean;
  receipt: UseReceiptExtractionReturn;
  categorySuggestion: string | null;
  storeSuggestion: string | null;
  onCategorySuggestionChange: (value: string | null) => void;
  onStoreSuggestionChange: (value: string | null) => void;
  onGoToSettings: () => void;
};

const EDITOR_SECTION_GAP = 14;

export function CategoryStorePicker({
  form,
  visible,
  receipt,
  categorySuggestion,
  storeSuggestion,
  onCategorySuggestionChange,
  onStoreSuggestionChange,
  onGoToSettings,
}: CategoryStorePickerProps) {
  const categoryForm = useCategoryForm();
  const storeForm = useStoreForm();
  const [showCategoryPicker, setShowCategoryPicker] = React.useState(false);
  const [showStorePicker, setShowStorePicker] = React.useState(false);
  const [showCategoryForm, setShowCategoryForm] = React.useState(false);
  const [showStoreForm, setShowStoreForm] = React.useState(false);
  const [categoryExtraOptions, setCategoryExtraOptions] = React.useState<
    { value: Id<'finance_categories'>; label: string; depth: number }[]
  >([]);
  const [storeExtraOptions, setStoreExtraOptions] = React.useState<
    { value: Id<'finance_stores'>; label: string }[]
  >([]);
  const categoryJustSavedRef = React.useRef(false);
  const storeJustSavedRef = React.useRef(false);

  React.useEffect(() => {
    // Reset optimistic entries for each editor session.
    if (visible) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCategoryExtraOptions([]);
      setStoreExtraOptions([]);
    }
  }, [visible]);

  const categoryBaseOptions = form.parentCategories.map((c) => ({
    value: c.id,
    label: c.name,
    depth: c.depth,
    leadingDotColor: c.color,
  }));
  const storeBaseOptions = form.stores.map((s) => ({ value: s.id, label: s.name }));
  const mergedCategoryOptions = React.useMemo(() => {
    const seen = new Set<string>();
    for (const option of categoryBaseOptions) seen.add(String(option.value));
    return [...categoryBaseOptions, ...categoryExtraOptions.filter((option) => !seen.has(String(option.value)))];
  }, [categoryBaseOptions, categoryExtraOptions]);
  const mergedStoreOptions = React.useMemo(() => {
    const seen = new Set<string>();
    for (const option of storeBaseOptions) seen.add(String(option.value));
    return [...storeBaseOptions, ...storeExtraOptions.filter((option) => !seen.has(String(option.value)))];
  }, [storeBaseOptions, storeExtraOptions]);
  const selectedCategoryLabel = React.useMemo(
    () => form.categoryId ? mergedCategoryOptions.find((option) => option.value === form.categoryId)?.label ?? null : null,
    [mergedCategoryOptions, form.categoryId],
  );
  const selectedStoreLabel = React.useMemo(
    () => form.storeId ? mergedStoreOptions.find((option) => option.value === form.storeId)?.label ?? null : null,
    [mergedStoreOptions, form.storeId],
  );
  const showCategory = form.kind !== 'initial_balance' && form.kind !== 'transfer';
  const showStore = showCategory;
  const catParentOptions = React.useMemo(
    () => form.parentCategories.map((c) => ({ id: c.id, name: c.name, depth: c.depth, color: c.color })),
    [form.parentCategories],
  );

  const handleCategoryFormClose = React.useCallback(() => {
    setShowCategoryForm(false);
    if (!categoryJustSavedRef.current) setShowCategoryPicker(true);
    categoryJustSavedRef.current = false;
  }, []);
  const handleStoreFormClose = React.useCallback(() => {
    setShowStoreForm(false);
    if (!storeJustSavedRef.current) setShowStorePicker(true);
    storeJustSavedRef.current = false;
  }, []);
  const handleAddNewCategory = React.useCallback(() => {
    setShowCategoryPicker(false);
    requestAnimationFrame(() => setShowCategoryForm(true));
  }, []);
  const handleAddNewStore = React.useCallback(() => {
    setShowStorePicker(false);
    requestAnimationFrame(() => setShowStoreForm(true));
  }, []);
  const handleCategorySaved = React.useCallback((item: { id: string; name: string }) => {
    categoryJustSavedRef.current = true;
    setCategoryExtraOptions((previous) => [...previous, { value: item.id as Id<'finance_categories'>, label: item.name, depth: 0 }]);
    form.setCategoryId(item.id as Id<'finance_categories'>);
    setShowCategoryForm(false);
  }, [form]);
  const handleStoreSaved = React.useCallback((item: { id: string; name: string }) => {
    storeJustSavedRef.current = true;
    setStoreExtraOptions((previous) => [...previous, { value: item.id as Id<'finance_stores'>, label: item.name }]);
    form.setStoreId(item.id as Id<'finance_stores'>);
    setShowStoreForm(false);
  }, [form]);

  return (
    <>
      {showCategory ? (
        <SheetSection label={t('finance.category').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <EntityPickerField
            selectedLabel={selectedCategoryLabel}
            placeholder={t('finance.select_category')}
            onPress={() => setShowCategoryPicker(true)}
            onClear={() => { form.setCategoryId(undefined); onCategorySuggestionChange(null); }}
          />
          {categorySuggestion ? <ReceiptSection state={receipt.state} onRun={receipt.run} onReset={receipt.reset} onGoToSettings={onGoToSettings} slot="category-suggestion" suggestion={categorySuggestion} /> : null}
        </SheetSection>
      ) : null}
      {showStore ? (
        <SheetSection label={t('finance.store').toUpperCase()} topGap={EDITOR_SECTION_GAP}>
          <EntityPickerField
            selectedLabel={selectedStoreLabel}
            placeholder={t('finance.no_store')}
            onPress={() => setShowStorePicker(true)}
            onClear={() => { form.setStoreId(undefined); onStoreSuggestionChange(null); }}
          />
          {storeSuggestion ? <ReceiptSection state={receipt.state} onRun={receipt.run} onReset={receipt.reset} onGoToSettings={onGoToSettings} slot="store-suggestion" suggestion={storeSuggestion} /> : null}
        </SheetSection>
      ) : null}
      {showCategory ? <PickerSheet<Id<'finance_categories'>> visible={showCategoryPicker} searchable onClose={() => setShowCategoryPicker(false)} title={t('finance.category')} options={mergedCategoryOptions} value={form.categoryId} onChange={(value) => { form.setCategoryId(value); onCategorySuggestionChange(null); }} addLabel={`+ ${t('finance.add_category')}`} onAddNew={handleAddNewCategory} /> : null}
      {showStore ? <PickerSheet<Id<'finance_stores'>> visible={showStorePicker} searchable onClose={() => setShowStorePicker(false)} title={t('finance.store')} options={mergedStoreOptions} value={form.storeId} onChange={(value) => { form.setStoreId(value); onStoreSuggestionChange(null); }} addLabel={`+ ${t('finance.add_store')}`} onAddNew={handleAddNewStore} /> : null}
      <CategoryFormModal visible={showCategoryForm} onClose={handleCategoryFormClose} form={categoryForm} parentOptions={catParentOptions} onSaved={handleCategorySaved} />
      <StoreFormModal visible={showStoreForm} onClose={handleStoreFormClose} form={storeForm} onSaved={handleStoreSaved} />
    </>
  );
}
