import { ProtectedRoute } from '@/lib/auth/authClient';
import { Slot } from 'expo-router';

export default function RoutinesLayout() {
  return (
    <ProtectedRoute>
      <Slot />
    </ProtectedRoute>
  );
}