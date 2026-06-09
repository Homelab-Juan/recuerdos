import { PublicOnlyRoute } from '@/lib/auth/authClient';
import { SignInScreen } from '@/lib/auth/components/SignInScreen';

export default function SignInRoute() {
  return (
    <PublicOnlyRoute>
      <SignInScreen />
    </PublicOnlyRoute>
  );
}
