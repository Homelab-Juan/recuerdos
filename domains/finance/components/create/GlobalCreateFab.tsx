import { useCallback, useMemo } from "react";
import { Pressable, StyleSheet } from "react-native";
import { Plus } from "lucide-react-native";

import { useCachedQuery } from "@/shared/hooks/useCachedQuery";
import { api, type Id } from "@/lib/convex/queries";
import { useTheme } from "@/shared/ui/theme";

import { useFinanceScope } from "../../hooks/useFinanceScope";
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
  const { colors } = useTheme();
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );
  const create = useGlobalCreate();

  const categories = useCachedQuery(
    api["finance/categories"].listCategories,
    scopeQueryParams,
  ) as { id: Id<"finance_categories">; name: string; isLeaf: boolean }[] | undefined;

  const categoryTree = useMemo(
    () =>
      flattenCategoryTree(
        (categories ?? []) as { id: Id<"finance_categories">; name: string; parentIds?: Id<"finance_categories">[] }[],
      ),
    [categories],
  );

  // First leaf is used as the default category for new budget rules.
  const firstLeafId = useMemo(
    () => (categories ?? []).find((c) => c.isLeaf)?.id,
    [categories],
  );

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
      <Pressable
        accessibilityLabel="Crear"
        onPress={handleOpen}
        style={({ pressed }) => [
          styles.fab,
          {
            backgroundColor: colors.primary,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Plus size={24} color="#fff" />
      </Pressable>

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

const styles = StyleSheet.create({
  fab: {
    position: "absolute",
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18,
    shadowRadius: 6,
    elevation: 6,
  },
});
