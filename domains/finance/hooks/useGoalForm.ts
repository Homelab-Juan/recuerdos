import { useCallback, useEffect, useState } from "react";

import { t } from "@/i18n";
import { useCurrentUserId } from "@/lib/auth";
import { goalRepository } from "@/lib/repositories";
import { resolveErrorMessage } from "@/shared/utils/resolveErrorMessage";
import { toDayKey } from "@/shared/utils/dateUtils";
import type { FinanceGoal } from "@/lib/types/finance";

export type UseGoalFormReturn = {
  name: string;
  setName: (value: string) => void;
  targetAmount: string;
  setTargetAmount: (value: string) => void;
  deadline: string;
  setDeadline: (value: string) => void;
  pace: string;
  setPace: (value: string) => void;
  pillar: "savings" | "investment";
  setPillar: (value: "savings" | "investment") => void;
  error: string | null;
  isSubmitting: boolean;
  isEditing: boolean;
  handleSubmit: () => Promise<boolean>;
  resetForm: () => void;
};

const INITIAL_STATE = {
  name: "",
  targetAmount: "",
  deadline: "",
  pace: "",
  pillar: "savings" as const,
};

function isValidDayKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00`);
  return !Number.isNaN(date.getTime()) && toDayKey(date) === value;
}

export function useGoalForm(
  initialPillar: "savings" | "investment" = "savings",
  initialGoal?: FinanceGoal | null,
): UseGoalFormReturn {
  const currentUserId = useCurrentUserId();

  const [name, setName] = useState(INITIAL_STATE.name);
  const [targetAmount, setTargetAmount] = useState(INITIAL_STATE.targetAmount);
  const [deadline, setDeadline] = useState(INITIAL_STATE.deadline);
  const [pace, setPace] = useState(INITIAL_STATE.pace);
  const [pillar, setPillar] = useState<"savings" | "investment">(initialPillar);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setTargetAmount(INITIAL_STATE.targetAmount);
    setDeadline(INITIAL_STATE.deadline);
    setPace(INITIAL_STATE.pace);
    setPillar(initialPillar);
    setError(null);
  }, [initialPillar]);

  useEffect(() => {
    if (!initialGoal) {
      resetForm();
      return;
    }
    setName(initialGoal.name);
    setTargetAmount(String(initialGoal.targetAmount));
    setDeadline(initialGoal.estimatedGoalDayKey ?? "");
    setPace(initialGoal.userMonthlyPace === undefined ? "" : String(initialGoal.userMonthlyPace));
    setPillar(initialGoal.pillar);
    setError(null);
  }, [initialGoal, resetForm]);

  const handleSubmit = useCallback(async () => {
    const target = Number.parseFloat(targetAmount.replace(",", "."));
    if (!name.trim()) {
      setError(t("errors.finance_name_required"));
      return false;
    }
    if (!Number.isFinite(target) || target <= 0) {
      setError(t("errors.finance_goal_target_invalid"));
      return false;
    }
    if (pace) {
      const parsedPace = Number.parseFloat(pace.replace(",", "."));
      if (!Number.isFinite(parsedPace) || parsedPace <= 0) {
        setError(t("errors.finance_goal_pace_invalid"));
        return false;
      }
    }
    if (deadline.trim() && !isValidDayKey(deadline.trim())) {
      setError(t("errors.finance_goal_deadline_invalid"));
      return false;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const trimmedDeadline = deadline.trim();
      if (initialGoal) {
        await goalRepository.update(initialGoal.id, {
          name: name.trim(),
          pillar,
          targetAmount: target,
          estimatedGoalDayKey: trimmedDeadline || null,
          userMonthlyPace: pace ? Number.parseFloat(pace.replace(",", ".")) : null,
        });
      } else {
        await goalRepository.create({
          userId: currentUserId!,
          name: name.trim(),
          pillar,
          targetAmount: target,
          startDayKey: toDayKey(new Date()),
          ...(trimmedDeadline ? { estimatedGoalDayKey: trimmedDeadline } : {}),
          ...(pace ? { userMonthlyPace: Number.parseFloat(pace.replace(",", ".")) } : {}),
          isActive: true,
        });
      }
      resetForm();
      return true;
    } catch (e) {
      setError(resolveErrorMessage(e));
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [currentUserId, deadline, initialGoal, name, pace, pillar, resetForm, targetAmount]);

  return {
    name,
    setName,
    targetAmount,
    setTargetAmount,
    deadline,
    setDeadline,
    pace,
    setPace,
    pillar,
    setPillar,
    error,
    isSubmitting,
    isEditing: Boolean(initialGoal),
    handleSubmit,
    resetForm,
  };
}
