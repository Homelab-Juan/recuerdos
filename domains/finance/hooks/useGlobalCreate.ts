import { useCallback, useMemo, useState } from "react";

import type { Id } from "@/lib/convex/queries";

/**
 * The four pillars exposed by the global `+` flow.
 */
export type CreatePillar = "income" | "expense" | "savings" | "investment";

/**
 * The two rule kinds the user can pick at the second step. Income,
 * expense, and investment are fixed-only; savings also supports a goal.
 */
export type CreateKind = "fixed" | "goal";

export type CreateStep =
  | { kind: "idle" }
  | { kind: "pillar" }
  | { kind: "type"; pillar: CreatePillar }
  | { kind: "fixed-form"; pillar: CreatePillar }
  | { kind: "goal-form"; pillar: CreatePillar };

export type UseGlobalCreateReturn = {
  step: CreateStep;
  open: () => void;
  choosePillar: (pillar: CreatePillar) => void;
  chooseType: (kind: CreateKind) => void;
  back: () => void;
  close: () => void;
  isOpen: boolean;
};

/**
 * Drives the 2-step global `+` modal flow.
 *
 *   idle  ─open─▶  pillar  ─choosePillar─▶  type
 *                  ▲                          │
 *                  └───── back ◀──────────────┘
 *                                             │
 *                                  ┌──────────┴──────────┐
 *                                  ▼                     ▼
 *                          fixed-form (pillar)   goal-form (pillar)
 *
 * The step machine is purely local state; the form modals are mounted
 * at the screen level and visible according to `step.kind`. This keeps
 * the modals testable in isolation.
 */
export function useGlobalCreate(
  defaultCategoryId?: Id<"finance_categories">,
): UseGlobalCreateReturn {
  const [step, setStep] = useState<CreateStep>({ kind: "idle" });

  const open = useCallback(() => {
    setStep({ kind: "pillar" });
  }, []);

  const choosePillar = useCallback((pillar: CreatePillar) => {
    // Income, expense, and investment use the fixed monthly form directly.
    if (pillar !== "savings") {
      setStep({ kind: "fixed-form", pillar });
      return;
    }
    setStep({ kind: "type", pillar });
  }, []);

  const chooseType = useCallback((kind: CreateKind) => {
    setStep((prev) => {
      if (prev.kind !== "type") return prev;
      if (prev.pillar !== "savings") return prev;
      if (kind === "fixed") return { kind: "fixed-form", pillar: prev.pillar };
      return { kind: "goal-form", pillar: prev.pillar };
    });
  }, []);

  const back = useCallback(() => {
    setStep((prev) => {
      switch (prev.kind) {
        case "type":
          return { kind: "pillar" };
        case "fixed-form":
        case "goal-form":
          // After entering a form, back goes to the type step only
          // if the pillar supports both kinds.
          if (prev.pillar !== "savings") {
            return { kind: "pillar" };
          }
          return { kind: "type", pillar: prev.pillar };
        default:
          return prev;
      }
    });
  }, []);

  const close = useCallback(() => {
    setStep({ kind: "idle" });
  }, []);

  const isOpen = useMemo(() => step.kind !== "idle", [step.kind]);

  void defaultCategoryId;
  return { step, open, choosePillar, chooseType, back, close, isOpen };
}
