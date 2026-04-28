import { HomeScreen } from '@/domains/home';
import { ProtectedRoute } from '@/lib/auth/authClient';

export default function IndexRoute() {
  return (
    <ProtectedRoute>
      <HomeScreen />
    </ProtectedRoute>
  );
}
