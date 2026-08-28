export const FINANCE_PERSISTENT_TAB_PATHS = [
  '/finance',
  '/finance/budget',
  '/finance/wealth',
  '/finance/recurrentes',
  '/finance/configuration',
] as const;

export type FinancePersistentTabPath = (typeof FINANCE_PERSISTENT_TAB_PATHS)[number];

export type FinanceRouteHistory = {
  entries: string[];
  index: number;
};

export function normalizeFinancePath(pathname: string) {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

/** Resolve only persistent tabs; secondary routes remain owned by Slot. */
export function resolveFinancePersistentTab(pathname: string): FinancePersistentTabPath | null {
  const normalized = normalizeFinancePath(pathname);
  return isFinancePersistentTabPath(normalized)
    ? (normalized as FinancePersistentTabPath)
    : null;
}

export function createFinanceRouteHistory(pathname = FINANCE_PERSISTENT_TAB_PATHS[0]): FinanceRouteHistory {
  return { entries: [normalizeFinancePath(pathname)], index: 0 };
}

export function navigateFinanceRoute(history: FinanceRouteHistory, pathname: string): FinanceRouteHistory {
  const normalized = normalizeFinancePath(pathname);
  if (history.entries[history.index] === normalized) return history;

  return {
    entries: [...history.entries.slice(0, history.index + 1), normalized],
    index: history.index + 1,
  };
}

export function traverseFinanceHistory(
  history: FinanceRouteHistory,
  direction: 'back' | 'forward',
): FinanceRouteHistory {
  const offset = direction === 'back' ? -1 : 1;
  return {
    ...history,
    index: Math.max(0, Math.min(history.entries.length - 1, history.index + offset)),
  };
}

export function currentFinanceRoute(history: FinanceRouteHistory) {
  return history.entries[history.index];
}

export function isFinancePersistentTabPath(pathname: string) {
  return FINANCE_PERSISTENT_TAB_PATHS.includes(
    normalizeFinancePath(pathname) as FinancePersistentTabPath,
  );
}

export function isFinanceSecondaryPath(pathname: string) {
  return pathname.startsWith('/finance/') && !isFinancePersistentTabPath(pathname);
}
