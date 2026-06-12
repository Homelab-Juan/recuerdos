export const APP_NAME = 'recuerdos';

export const WORKOUT_NAV_ITEMS = [
  { href: '/workouts', label: 'tabs.workouts' as const },
  { href: '/routines', label: 'tabs.routines' as const },
] as const;

export const HEALTH_NAV_ITEMS = [
  { href: '/health', label: 'health.summary' as const },
  { href: '/health/history', label: 'health.history_title' as const },
  { href: '/health/settings', label: 'health.settings' as const },
] as const;

export const FINANCE_NAV_ITEMS = [
  { href: '/finance', label: 'finance.dashboard' as const },
  { href: '/finance/movimientos', label: 'finance.transactions' as const },
  { href: '/finance/planificacion', label: 'finance.planning' as const },
  { href: '/finance/presupuesto', label: 'finance.budget_tab' as const },
  { href: '/finance/categorias', label: 'finance.categories' as const },
  { href: '/finance/cuentas', label: 'finance.accounts' as const },
] as const;
