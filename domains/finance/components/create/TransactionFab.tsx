import { useCallback, useMemo, useState } from "react";

import { useCachedQuery } from "@/shared/hooks/useCachedQuery";
import { api, type Id } from "@/lib/convex/queries";
import { FloatingActionButton } from "@/shared/ui/components";

import { useFinanceScope } from "../../hooks/useFinanceScope";
import { useTransactionForm } from "../../hooks/useTransactionForm";
import { flattenCategoryTree } from "../../utils";
import { FinanceTransactionEditorModal } from "../transactions/FinanceTransactionEditorModal";

export function TransactionFab() {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const groupId = scopeQueryParams.scope === "group" ? scopeQueryParams.groupId : undefined;

  const accounts = useCachedQuery(
    api["finance/accounts"].listAccounts,
    scopeQueryParams,
  ) as { id: Id<"finance_accounts">; name: string }[] | undefined;

  const categories = useCachedQuery(
    api["finance/categories"].listCategories,
    scopeQueryParams,
  ) as { id: Id<"finance_categories">; name: string; isLeaf: boolean; parentIds?: Id<"finance_categories">[] }[] | undefined;

  const stores = useCachedQuery(
    api["finance/stores"].listStores,
    scopeQueryParams,
  ) as { id: Id<"finance_stores">; name: string }[] | undefined;

  const categoryTree = useMemo(
    () => flattenCategoryTree(categories ?? []),
    [categories],
  );

  const form = useTransactionForm(
    accounts ?? [],
    categoryTree,
    stores ?? [],
    groupId,
  );

  const [isOpen, setIsOpen] = useState(false);

  const open = useCallback(() => {
    form.resetForm();
    setIsOpen(true);
  }, [form]);

  const close = useCallback(() => {
    form.resetForm();
    setIsOpen(false);
  }, [form]);

  return (
    <>
      <FloatingActionButton onPress={open} />

      <FinanceTransactionEditorModal
        visible={isOpen}
        onClose={close}
        form={form}
      />
    </>
  );
}
