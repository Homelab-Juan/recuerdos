export const FINANCE_PERSISTENT_TAB_PATHS = [
  '/finance',
  '/finance/budget',
  '/finance/wealth',
  '/finance/recurrentes',
  '/finance/configuration',
] as const;

export type FinancePersistentTabPath = (typeof FINANCE_PERSISTENT_TAB_PATHS)[number];

export function normalizeFinancePath(pathname: string) {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

export function isFinancePersistentTabPath(pathname: string) {
  return FINANCE_PERSISTENT_TAB_PATHS.includes(
    normalizeFinancePath(pathname) as FinancePersistentTabPath,
  );
}

export function isFinanceSecondaryPath(pathname: string) {
  return pathname.startsWith('/finance/') && !isFinancePersistentTabPath(pathname);
}
