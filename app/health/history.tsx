import { HealthHistoryScreen } from '@/features/health';
import { ProtectedRoute } from '@/lib/auth/authClient';

export default function HealthHistoryRoute() {
  return (
    <ProtectedRoute>
      <HealthHistoryScreen />
    </ProtectedRoute>
  );
}
