import { TiendasScreen } from '@/domains/finance';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function FinanceTiendasRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.stores')}>
      <TiendasScreen />
    </RouteErrorBoundary>
  );
}
