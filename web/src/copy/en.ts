/**
 * English copy dictionary + typed `t()` helper (redesign D3).
 * No i18n framework: every new UI string lands here behind a key, so
 * adding a locale later is mechanical. Registry labels live here too
 * (task 02). Keys are namespaced by surface (`api.*`, `theme.*`, …).
 * Parameters interpolate as `{name}` placeholders.
 */
export const en = {
  'api.ok': 'API OK',
  'api.connecting': 'API connecting…',
  'api.unreachable': 'API unreachable',
  'theme.label': 'Theme',
  'theme.light': 'Light',
  'theme.dark': 'Dark',
  'theme.auto': 'Auto',
  'settings.title': 'Settings',
  'device.thisDevice': 'This device',
  'device.online': 'online',
  'device.offline': 'offline',
  'device.queued': '{count} queued on this device',
  'device.otherTab': 'sync handled by another tab',
  'device.checking': 'Checking…',
  'nav.finance': 'Finance',
  'nav.health': 'Health',
  'nav.summary': 'Summary',
  'nav.transactions': 'Transactions',
  'nav.accounts': 'Accounts',
  'nav.trends': 'Trends',
  'nav.measurements': 'Measurements',
  'nav.financeSettings': 'Finance settings',
  'nav.healthSettings': 'Health settings',
  'nav.settings': 'Settings',
  'nav.primary': 'Primary navigation',
  'nav.domains': 'Domains',
  'auth.logout': 'Log out',
  'menu.open': 'Open menu',
  'menu.account': 'Account',
  'menu.apiStatus': 'API status',
  'account.signedInAs': 'Signed in as {name}',
  'nav.financeSections': 'Finance sections',
  'nav.healthSections': 'Health sections',
  'action.addTransaction': 'Add transaction',
  'common.close': 'Close',
  'settings.household': 'Household',
  'settings.appearance': 'Appearance',
  'settings.account': 'Account',
  'finance.totalBalance': 'Total balance',
  'finance.sharedBalance': 'Shared',
  'finance.privateBalance': 'Your private accounts',
  'finance.income': 'Income',
  'finance.expenses': 'Expenses',
  'finance.net': 'Net',
  'finance.thisPeriod': 'This period',
  'finance.netSubline': 'Income minus expenses',
  'finance.periodThisMonth': 'This month',
  'finance.periodLast30': 'Last 30 days',
  'finance.periodCustom': 'Custom',
  'finance.periodFrom': 'Period from',
  'finance.periodTo': 'Period to',
  'finance.periodRange': '{from} – {to}',
  'finance.totalsUnavailable':
    'Server totals are unavailable right now (you may be offline). Connect to load them — totals are never estimated from the offline subset.',
  'finance.totalsLoading': 'Loading totals…',
  'finance.totalsFor': 'Server totals for {from} to {to}, last synchronized {when}',
  'finance.totalsStale': ' — may be stale while offline',
  'finance.totalsQueued': ' Queued changes are not included until they synchronize.',
  'finance.byCategory': 'By category (period)',
  'finance.manage': 'Manage',
  'finance.newAccount': 'New account',
  'finance.recentTransactions': 'Recent transactions',
  'finance.viewAll': 'View all',
  'finance.noTransactionsPeriod': 'No transactions in this period',
  'finance.noTransactionsHint': 'Add your first one to start tracking income and expenses.',
  'finance.uncategorised': 'Uncategorised',
  'finance.privateYours': 'Private · yours',
  'finance.archived': 'Archived',
  'finance.noAccounts': 'No accounts yet. Create your first shared account below.',
} as const;

export type CopyKey = keyof typeof en;

export function t(key: CopyKey, params?: Record<string, string | number>): string {
  const template: string = en[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}
