import { HealthDashboardScreen } from '@/features/health';
import { ProtectedRoute } from '@/lib/auth/authClient';

export default function HealthRoute() {
  return (
    <ProtectedRoute>
      <HealthDashboardScreen />
    </ProtectedRoute>
  );
}
