import { CategoriasScreen } from '@/domains/finance';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function FinanceCategoriasRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.categories')}>
      <CategoriasScreen />
    </RouteErrorBoundary>
  );
}
