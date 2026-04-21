import { RouteErrorBoundary } from '@/components/ui/RouteErrorBoundary';
import { CuentasScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinanceCuentasRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.accounts')}>
      <CuentasScreen />
    </RouteErrorBoundary>
  );
}
