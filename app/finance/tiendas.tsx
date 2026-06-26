import { StoresScreen } from '@/domains/finance';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function FinanceTiendasRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.stores')}>
      <StoresScreen />
    </RouteErrorBoundary>
  );
}
