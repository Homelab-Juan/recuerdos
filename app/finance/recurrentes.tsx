import { RecurrentesScreen } from '@/domains/finance';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function FinanceRecurrentesRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.recurring')}>
      <RecurrentesScreen />
    </RouteErrorBoundary>
  );
}
