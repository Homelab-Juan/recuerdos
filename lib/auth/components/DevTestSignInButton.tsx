import { DEV_TEST_LOGIN_TEST_ID, useDevTestSignIn } from "@/lib/auth/devTestLogin";
import { t } from "@/i18n";
import { Badge, Button } from "@/shared/ui/components";
import { useTheme } from "@/shared/ui/theme";
import React from "react";

/**
 * Dev-only sign-in button for the fixed test account. Rendered by
 * `SignInScreen` only inside an `__DEV__` branch; the module itself is
 * stubbed out of production bundles (see `devTestLogin.ts`).
 */
export function DevTestSignInButton() {
  const { signInAsDevTestAccount } = useDevTestSignIn();
  // useTheme remainder: the EA2 "dev" badge (proposal §6.21) uses the
  // cardAlt/outlineVariant color tokens — both optional keys, with the same
  // fallbacks as the theme vars in ThemeProvider.
  const { colors } = useTheme();

  return (
    <Button
      variant="secondary"
      label={t("auth.sign_in_as_dev_test")}
      testID={DEV_TEST_LOGIN_TEST_ID}
      rightIcon={
        <Badge
          label={t("auth.dev_test_marker")}
          tone="neutral"
          style={{
            backgroundColor: colors.cardAlt ?? colors.card,
            borderColor: colors.outlineVariant ?? colors.border,
          }}
        />
      }
      onPress={() => void signInAsDevTestAccount()}
    />
  );
}
