import { ConfigurationScreen } from '@/domains/finance';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function FinanceConfiguracionRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.configuration')}>
      <ConfigurationScreen />
    </RouteErrorBoundary>
  );
}
