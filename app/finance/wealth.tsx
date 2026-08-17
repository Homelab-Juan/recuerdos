import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { WealthScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinanceWealthRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('wealth.title')}>
      <WealthScreen />
    </RouteErrorBoundary>
  );
}