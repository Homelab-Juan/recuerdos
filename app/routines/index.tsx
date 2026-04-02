import { RoutinesScreen } from '@/domains/routines';
import { ProtectedRoute } from '@/lib/auth/authClient';

export default function RoutinesRoute() {
  return (
    <ProtectedRoute>
      <RoutinesScreen />
    </ProtectedRoute>
  );
}
