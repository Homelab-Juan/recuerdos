import { MonthlySummaryView } from '@/domains/finance/views/monthly-summary/MonthlySummaryView';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function FinanceMonthlySummaryRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('finance.monthly_summary_title')}>
      <MonthlySummaryView />
    </RouteErrorBoundary>
  );
}
