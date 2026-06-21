import { api as convexApi } from '@/convex/_generated/api';
import { useMutation as convexUseMutation } from 'convex/react';
import type { FunctionReference } from 'convex/server';

export type { Id } from '@/convex/_generated/dataModel';
export { useMutation as useConvexMutation } from 'convex/react';
export const api: typeof convexApi & Record<string, any> = convexApi as any;

/**
 * Drop-in replacement for `useConvexMutation` that supports
 * Convex's `optimisticUpdate` second-argument form. The plain
 * `useConvexMutation` re-export above loses the generic type
 * information that the optimistic update needs.
 *
 * Usage:
 *   const setBudget = useOptimisticConvexMutation(
 *     api['finance/budgetRules'].setBudgetForMonth,
 *     (localStore, args) => { ... },
 *   );
 *
 * The returned function is the standard `ReactMutation`
 * (callable, returns a Promise). Optimistic updates are
 * applied automatically; on server rejection, Convex
 * rolls them back.
 */
export function useOptimisticConvexMutation<Mutation extends FunctionReference<'mutation'>>(
  mutation: Mutation,
  optimisticUpdate: (
    localStore: {
      getQuery: <Q extends FunctionReference<'query'>>(
        q: Q,
        ...args: unknown[]
      ) => unknown;
      setQuery: <Q extends FunctionReference<'query'>>(
        q: Q,
        args: unknown,
        value: unknown,
      ) => void;
    },
    args: Mutation['_args'],
  ) => void,
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return convexUseMutation(mutation as any).withOptimisticUpdate(optimisticUpdate as any);
}
