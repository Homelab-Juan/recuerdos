const ROUTE_TITLE_KEYS: ReadonlyArray<readonly [prefix: string, key: string]> = [
  ['/finance/accounts', 'finance.accounts'],
  ['/finance/categories', 'finance.categories'],
  ['/finance/stores', 'finance.stores'],
  ['/finance/recurrentes', 'finance.recurring_title'],
  ['/finance/budget', 'finance.budget_title'],
  ['/finance/wealth', 'wealth.title'],
  // Retired alias (finding #6): redirects to /finance/accounts, so it
  // shares the survivor's title instead of "Configuración".
  ['/finance/configuration', 'finance.accounts'],
  ['/finance/loans', 'finance.loan_singular'],
  ['/finance/summary', 'finance.monthly_summary_title'],
  ['/finance/spending-by-hour-store', 'finance.spending_by_hour_store_title'],
  ['/finance', 'finance.title'],
  ['/workouts/timeseries', 'workouts.timeseries_title'],
  ['/workouts/plan-vs-actual', 'workouts.plan_vs_actual_title'],
  ['/workouts', 'tabs.workouts'],
  ['/health/trends', 'health.trends_title'],
  ['/health/goal-history', 'health.goal_history_title'],
  ['/health', 'tabs.health'],
  ['/hogar', 'hogar.title'],
  ['/social', 'social.title'],
  ['/settings/user', 'settings.user_title'],
  ['/auth/signin', 'auth.sign_in_title'],
  ['/auth/signout', 'auth.sign_out'],
  ['/', 'tabs.nav_home'],
];

export function resolveRouteTitleKey(pathname: string): string {
  let match: { prefix: string; key: string } | undefined;

  for (const [prefix, key] of ROUTE_TITLE_KEYS) {
    const matches =
      prefix === '/'
        ? pathname === '/'
        : pathname === prefix || pathname.startsWith(`${prefix}/`);

    if (matches && (!match || prefix.length > match.prefix.length)) {
      match = { prefix, key };
    }
  }

  return match?.key ?? 'app.name';
}
