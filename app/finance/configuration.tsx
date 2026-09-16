import { Redirect } from 'expo-router';

/**
 * Retired alias (finding #6): the "Cuentas" destination lives at
 * `/finance/accounts`. This route only redirects there so old
 * bookmarks/deep links keep working.
 */
export default function FinanceConfigurationRoute() {
  return <Redirect href="/finance/accounts" />;
}
