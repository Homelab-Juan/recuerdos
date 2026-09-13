import { DEV_TEST_LOGIN_TEST_ID, useDevTestSignIn } from "@/lib/auth/devTestLogin";
import { t } from "@/i18n";
import { Button } from "@/shared/ui/components";
import React from "react";

/**
 * Dev-only sign-in button for the fixed test account. Rendered by
 * `SignInScreen` only inside an `__DEV__` branch; the module itself is
 * stubbed out of production bundles (see `devTestLogin.ts`).
 */
export function DevTestSignInButton() {
  const { signInAsDevTestAccount } = useDevTestSignIn();

  return (
    <Button
      variant="secondary"
      label={t("auth.sign_in_as_dev_test")}
      testID={DEV_TEST_LOGIN_TEST_ID}
      onPress={() => void signInAsDevTestAccount()}
    />
  );
}
