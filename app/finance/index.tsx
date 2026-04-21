import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { FinanceScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinanceRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('tabs.finance')}>
      <FinanceScreen />
    </RouteErrorBoundary>
  );
}
