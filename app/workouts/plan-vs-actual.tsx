import { PlanVsActualView } from '@/domains/workouts/views/plan-vs-actual/PlanVsActualView';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function PlanVsActualRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('workouts.plan_vs_actual_title')}>
      <PlanVsActualView />
    </RouteErrorBoundary>
  );
}
