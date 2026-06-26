import { CategoriesScreen } from '@/domains/finance';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function FinanceCategoriesRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.categories')}>
      <CategoriesScreen />
    </RouteErrorBoundary>
  );
}
