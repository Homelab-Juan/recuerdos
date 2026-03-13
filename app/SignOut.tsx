import { useAuthActions } from "@convex-dev/auth/react";
import { Button } from "react-native";
import { t } from "../src/i18n";
 
export default function SignOut() {
  const { signOut } = useAuthActions();
  return <Button onPress={() => void signOut()} title={t("auth.sign_out")} />;
}
