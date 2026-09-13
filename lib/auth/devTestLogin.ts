import { t } from "@/i18n";
import { useAuthActions } from "@convex-dev/auth/react";
import { Alert } from "react-native";

/**
 * Dev-only test login (fixed test account, real Convex Auth session).
 *
 * IMPORTANT — production exclusion: this module must ONLY ever be loaded
 * from inside an `if (__DEV__)` branch via `require()` (never a static
 * `import`), and `metro.config.js` maps it to an empty stub for production
 * builds. Both guards exist so a production bundle provably contains no
 * reference to the test account, its password, or the password sign-in call.
 * See the branch note `docs/tasks/test-infra-dev-auth-login.md`.
 */

/** Fixed test account. Exists only in the dev Convex deployment. */
export const DEV_TEST_ACCOUNT_EMAIL = "e2e-dev@recuerdos.local";

/** Playwright hook: `page.getByTestId(DEV_TEST_LOGIN_TEST_ID)`. */
export const DEV_TEST_LOGIN_TEST_ID = "dev-test-sign-in-button";

/**
 * Password for the fixed test account. Overridable at build time for CI;
 * the committed default only ever unlocks the dev-database test account
 * (the Password provider is not registered on the prod deployment).
 */
export function getDevTestPassword(): string {
  return process.env.EXPO_PUBLIC_E2E_DEV_TEST_PASSWORD ?? "recuerdos-dev-test-0001";
}

export interface DevTestSignInHandle {
  signInAsDevTestAccount(): Promise<void>;
}

/**
 * Signs in with the fixed test account via the Convex Auth Password
 * provider. First run creates the account (`signUp` flow, Scrypt-hashed
 * server-side); later runs use `signIn`. Either way Convex issues a real
 * session JWT, so `useAuthState` verifies it through the exact same
 * `api.users.viewer` path as an OAuth login and the guarded routes run
 * unchanged.
 */
export function useDevTestSignIn(): DevTestSignInHandle {
  const { signIn } = useAuthActions();

  const signInAsDevTestAccount = async (): Promise<void> => {
    const email = DEV_TEST_ACCOUNT_EMAIL;
    const password = getDevTestPassword();
    try {
      try {
        await signIn("password", { flow: "signIn", email, password });
      } catch (error) {
        // First run: the test account does not exist yet — the server
        // reports `InvalidAccountId` (missing account) or
        // `Invalid credentials`. Create it, which also establishes the
        // session. Any other error (e.g. wrong password for an existing
        // account) is rethrown.
        const message = error instanceof Error ? error.message : String(error);
        if (!/invalidaccountid|invalid credentials/i.test(message)) {
          throw error;
        }
        await signIn("password", { flow: "signUp", email, password });
      }
    } catch (error) {
      console.error("[auth] dev test sign-in failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      Alert.alert(t("auth.sign_in_failed"), String(error));
    }
  };

  return { signInAsDevTestAccount };
}
