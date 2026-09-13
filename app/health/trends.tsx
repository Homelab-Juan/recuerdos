import { HealthTrendsView } from '@/domains/health/views/health-trends/HealthTrendsView';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function HealthTrendsRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('health.trends_title')}>
      <HealthTrendsView />
    </RouteErrorBoundary>
  );
}
