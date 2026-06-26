import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import { BudgetScreen } from '@/domains/finance';
import { t } from '@/i18n';

export default function FinancePresupuestoRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.budget_title')}>
      <BudgetScreen />
    </RouteErrorBoundary>
  );
}