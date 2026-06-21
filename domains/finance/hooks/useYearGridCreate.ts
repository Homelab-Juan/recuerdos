import { useCallback, useMemo, useState } from 'react';

import type { Pillar } from '../components/presupuesto/pillarColors';

/**
 * The four pillars exposed by the year-grid `+` entry
 * point. Mirrors `useGlobalCreate`'s `CreatePillar`
 * shape but is defined here to keep the year-grid
 * dependencies narrow (it doesn't need the goal-form
 * union or the older legacy types).
 */
export type YearGridCreatePillar = Pillar;

/**
 * The two rule kinds the user can pick at the second
 * step. Income and expense are fixed-only, savings and
 * investment allow both fixed (recurring) and goal
 * (one-time-style with a deadline).
 */
export type YearGridCreateKind = 'fixed' | 'goal';

export type YearGridCreateStep =
  | { kind: 'idle' }
  | { kind: 'type'; pillar: Pillar }
  | { kind: 'fixed-form'; pillar: Pillar }
  | { kind: 'goal-form'; pillar: Pillar };

export type YearGridCreateAction =
  | { type: 'openPillarScoped'; pillar: Pillar }
  | { type: 'chooseType'; kind: YearGridCreateKind }
  | { type: 'back' }
  | { type: 'close' };

export type UseYearGridCreateReturn = {
  step: YearGridCreateStep;
  /**
   * Open the create flow pre-scoped to `pillar`. Skips
   * the pillar-picker step entirely (the section header
   * is the choice). Income/expense land in the fixed
   * form directly; savings/investment land in the type
   * picker first.
   */
  openPillarScoped: (pillar: Pillar) => void;
  chooseType: (kind: YearGridCreateKind) => void;
  back: () => void;
  close: () => void;
  isOpen: boolean;
};

/**
 * Pure step-machine reducer. Exported for unit testing —
 * the hook is a thin `useReducer` wrapper over this
 * function.
 *
 *   idle
 *     └openPillarScoped(income|expense)──▶ fixed-form
 *     └openPillarScoped(savings|investment)──▶ type
 *                                                       │
 *                                            ┌──────────┴──────────┐
 *                                            ▼                     ▼
 *                                       fixed-form           goal-form
 */
export function reduceYearGridCreate(
  step: YearGridCreateStep,
  action: YearGridCreateAction,
): YearGridCreateStep {
  switch (action.type) {
    case 'openPillarScoped': {
      // Income and expense skip the type step (only "fixed"
      // is valid for them). Savings and investment allow
      // both, so they go to the type picker.
      if (action.pillar === 'income' || action.pillar === 'expense') {
        return { kind: 'fixed-form', pillar: action.pillar };
      }
      return { kind: 'type', pillar: action.pillar };
    }
    case 'chooseType': {
      if (step.kind !== 'type') return step;
      if (action.kind === 'fixed') {
        return { kind: 'fixed-form', pillar: step.pillar };
      }
      return { kind: 'goal-form', pillar: step.pillar };
    }
    case 'back': {
      switch (step.kind) {
        case 'type':
          return { kind: 'idle' };
        case 'fixed-form':
        case 'goal-form':
          // After entering a form, back goes to the type
          // step only if the pillar supports both kinds.
          if (step.pillar === 'income' || step.pillar === 'expense') {
            return { kind: 'idle' };
          }
          return { kind: 'type', pillar: step.pillar };
        default:
          return step;
      }
    }
    case 'close':
      return { kind: 'idle' };
  }
}

const INITIAL_STEP: YearGridCreateStep = { kind: 'idle' };

/**
 * Drives the 1-step (income/expense) or 2-step
 * (savings/investment) year-grid `+` flow. Pre-scoped
 * to a single pillar — the section header is the
 * choice. The state machine is purely local; the form
 * modals are mounted at the year-grid level and visible
 * according to `step.kind`.
 */
export function useYearGridCreate(): UseYearGridCreateReturn {
  const [step, setStep] = useState<YearGridCreateStep>(INITIAL_STEP);

  const openPillarScoped = useCallback(
    (pillar: Pillar) =>
      setStep((prev) => reduceYearGridCreate(prev, { type: 'openPillarScoped', pillar })),
    [],
  );

  const chooseType = useCallback(
    (kind: YearGridCreateKind) =>
      setStep((prev) => reduceYearGridCreate(prev, { type: 'chooseType', kind })),
    [],
  );

  const back = useCallback(
    () => setStep((prev) => reduceYearGridCreate(prev, { type: 'back' })),
    [],
  );

  const close = useCallback(
    () => setStep((prev) => reduceYearGridCreate(prev, { type: 'close' })),
    [],
  );

  const isOpen = useMemo(() => step.kind !== 'idle', [step]);

  return { step, openPillarScoped, chooseType, back, close, isOpen };
}
