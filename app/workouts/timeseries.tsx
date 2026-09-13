import { WorkoutTimeSeriesView } from '@/domains/workouts/views/workout-timeseries/WorkoutTimeSeriesView';
import { t } from '@/i18n';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';

export default function WorkoutTimeSeriesRoute() {
  return (
    <RouteErrorBoundary contextLabel={t('workouts.timeseries_title')}>
      <WorkoutTimeSeriesView />
    </RouteErrorBoundary>
  );
}
