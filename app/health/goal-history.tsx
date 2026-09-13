import { StepsGoalHistoryView } from '@/domains/health/views/steps-goal-history/StepsGoalHistoryView';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function StepsGoalHistoryRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('health.goal_history_title')}>
      <StepsGoalHistoryView />
    </RouteErrorBoundary>
  );
}
