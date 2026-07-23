import { useCallback, useEffect, useMemo, useState } from "react";

import { useCurrentUserId } from "@/lib/auth";
import { categoryRepository } from "@/lib/repositories";
import type { Id } from "@/lib/convex/queries";
import type { Category } from "@/lib/types/finance";
import { FloatingActionButton } from "@/shared/ui/components";

import {
  useBudgetRuleForm,
  useGlobalCreate,
  useGoalForm,
} from "../../hooks";
import { flattenCategoryTree } from "../../utils";
import { BudgetRuleFormModal } from "./BudgetRuleFormModal";
import { GoalFormModal } from "./GoalFormModal";
import { PillarPickerModal } from "./PillarPickerModal";
import { RuleTypePickerModal } from "./RuleTypePickerModal";

export type GlobalCreateFabProps = {
  onCreated?: (kind: "fixed" | "goal") => void;
};

/**
 * Top-right floating action button driving the 2-step global `+` flow.
 *
 *   idle ──tap──▶ pillar ──pick──▶ type
 *                                    │
 *                       ┌────────────┴────────────┐
 *                       ▼                         ▼
 *                  fixed-form(pillar)      goal-form(pillar)
 *
 * Income/expense skip the type step. Each form modal is a thin wrapper
 * around the form hook; on success it calls `onSuccess` (which we wire
 * to the create-flow close + the optional `onCreated` callback) and
 * then closes itself.
 */
export function GlobalCreateFab({ onCreated }: GlobalCreateFabProps) {
  const userId = useCurrentUserId();
  const create = useGlobalCreate();
  const [categories, setCategories] = useState<Category[]>([]);

  useEffect(() => {
    if (!userId) {
      setCategories([]);
      return;
    }
    let cancelled = false;
    categoryRepository.list(userId).then((rows) => {
      if (!cancelled) setCategories(rows);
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

  // First leaf is used as the default category for new budget rules.
  const firstLeafId = useMemo(() => {
    const parentIds = new Set(categories.flatMap((c) => c.parentIds ?? []));
    return categories.find((c) => !parentIds.has(c.id))?.id as Id<'finance_categories'> | undefined;
  }, [categories]);

  // All form hooks are constructed unconditionally so React's hook
  // order is stable. The unused ones are simply not rendered.
  const incomeForm = useBudgetRuleForm("income", firstLeafId);
  const expenseForm = useBudgetRuleForm("expense", firstLeafId);
  const savingsForm = useBudgetRuleForm("savings", firstLeafId);
  const investmentForm = useBudgetRuleForm("investment", firstLeafId);
  const goalSavingsForm = useGoalForm("savings");
  const goalInvestmentForm = useGoalForm("investment");

  const handleCreated = useCallback(
    (kind: "fixed" | "goal") => {
      create.close();
      onCreated?.(kind);
    },
    [create, onCreated],
  );

  // Reset every form on FAB open. Each pillar has its own form
  // instance; without this they keep their previous selection and
  // the next user-tap inherits a stale category / amount. The
  // previous version only reset the active form on close, which
  // was fine in isolation but easy to confuse with "create a fresh
  // form" UX.
  const handleOpen = useCallback(() => {
    incomeForm.resetForm();
    expenseForm.resetForm();
    savingsForm.resetForm();
    investmentForm.resetForm();
    goalSavingsForm.resetForm();
    goalInvestmentForm.resetForm();
    create.open();
  }, [
    create,
    incomeForm,
    expenseForm,
    savingsForm,
    investmentForm,
    goalSavingsForm,
    goalInvestmentForm,
  ]);

  const activeForm =
    create.step.kind === "fixed-form"
      ? create.step.pillar === "income"
        ? incomeForm
        : create.step.pillar === "expense"
        ? expenseForm
        : create.step.pillar === "savings"
        ? savingsForm
        : investmentForm
      : null;
  const goalFormStep =
    create.step.kind === "goal-form" ? create.step : null;
  const activeGoalForm =
    goalFormStep && goalFormStep.pillar === "savings"
      ? goalSavingsForm
      : goalFormStep
      ? goalInvestmentForm
      : null;
  const goalPillar = goalFormStep ? goalFormStep.pillar : undefined;

  return (
    <>
      <FloatingActionButton onPress={handleOpen} />

      <PillarPickerModal
        visible={create.step.kind === "pillar"}
        onClose={create.close}
        onPick={create.choosePillar}
      />

      {create.step.kind === "type" ? (
        <RuleTypePickerModal
          visible
          pillar={create.step.pillar}
          onClose={create.close}
          onPick={create.chooseType}
        />
      ) : null}

      {activeForm ? (
        <BudgetRuleFormModal
          visible
          onClose={create.close}
          onSuccess={() => handleCreated("fixed")}
          form={activeForm}
          categories={categoryTree.map((c) => ({ id: c.id, name: c.name, depth: c.depth }))}
        />
      ) : null}

      {activeGoalForm && goalPillar ? (
        <GoalFormModal
          visible
          onClose={create.close}
          onSuccess={() => handleCreated("goal")}
          form={activeGoalForm}
          initialPillar={goalPillar as "savings" | "investment"}
        />
      ) : null}
    </>
  );
}


