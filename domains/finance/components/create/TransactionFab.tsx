import { useCallback, useEffect, useMemo, useState } from "react";

import { useCurrentUserId } from "@/lib/auth";
import { accountRepository, categoryRepository, storeRepository } from "@/lib/repositories";
import type { Id } from "@/lib/convex/queries";
import type { AccountRow, Category, Store } from "@/lib/types/finance";
import { FloatingActionButton } from "@/shared/ui/components";

import { useTransactionForm } from "../../hooks/useTransactionForm";
import { flattenCategoryTree } from "../../utils";
import { FinanceTransactionEditorModal } from "../transactions/FinanceTransactionEditorModal";

export function TransactionFab() {
  const userId = useCurrentUserId();
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [stores, setStores] = useState<Store[]>([]);

  useEffect(() => {
    if (!userId) {
      setAccounts([]);
      setCategories([]);
      setStores([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      accountRepository.list(userId),
      categoryRepository.list(userId),
      storeRepository.list(userId),
    ]).then(([accountRows, categoryRows, storeRows]) => {
      if (!cancelled) {
        setAccounts(accountRows);
        setCategories(categoryRows);
        setStores(storeRows);
      }
    });
    return () => { cancelled = true; };
  }, [userId]);

  const categoryTree = useMemo(
    () =>
      flattenCategoryTree(
        categories.map((c) => ({ id: c.id as unknown as Id<'finance_categories'>, name: c.name, parentIds: c.parentIds as unknown as Id<'finance_categories'>[] })),
      ),
    [categories],
  );

  const form = useTransactionForm(
    accounts.map((a) => ({ id: a.id as unknown as Id<'finance_accounts'>, name: a.name, userId: a.userId as unknown as Id<'users'> })),
    categoryTree,
    stores.map((s) => ({ id: s.id as unknown as Id<'finance_stores'>, name: s.name })),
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
