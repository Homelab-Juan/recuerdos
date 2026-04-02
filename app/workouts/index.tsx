import { WorkoutsScreen } from '@/domains/workouts';
import { ProtectedRoute } from '@/lib/auth/authClient';

export default function WorkoutsRoute() {
  return (
    <ProtectedRoute>
      <WorkoutsScreen />
    </ProtectedRoute>
  );
}
