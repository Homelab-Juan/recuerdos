/**
 * Production stub for `@/lib/auth/devTestLogin`.
 *
 * `metro.config.js` resolves the dev-only login module to this file for
 * production builds, so the test-account email, password, and password
 * sign-in call can never appear in a production bundle — even if a future
 * change accidentally references the module outside an `__DEV__` branch,
 * production gets these fail-safe stubs (the hook throws instead of
 * signing in).
 */
export const DEV_TEST_ACCOUNT_EMAIL = "";
export const DEV_TEST_LOGIN_TEST_ID = "";

export function getDevTestPassword(): string {
  return "";
}

export interface DevTestSignInHandle {
  signInAsDevTestAccount(): Promise<void>;
}

export function useDevTestSignIn(): DevTestSignInHandle {
  return {
    signInAsDevTestAccount: async () => {
      throw new Error("Dev test login is unavailable in production builds.");
    },
  };
}
