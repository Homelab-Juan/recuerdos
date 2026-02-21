import { useAuthActions } from "@convex-dev/auth/react";
import { makeRedirectUri } from "expo-auth-session";
import { openAuthSessionAsync } from "expo-web-browser";
import { Alert, Button, Platform } from "react-native";

const redirectTo = makeRedirectUri({ scheme: "recuerdos" });

export default function SignIn() {
  const { signIn } = useAuthActions();
  const handleSignIn = async () => {
    try {
      const { redirect } = await signIn("github", { redirectTo });
      if (Platform.OS === "web") {
        return;
      }
      const result = await openAuthSessionAsync(redirect!.toString(), redirectTo);
      if (result.type === "success") {
        const { url } = result;
        const code = new URL(url).searchParams.get("code")!;
        await signIn("github", { code });
      }
    } catch (e) {
      Alert.alert("Sign in failed", String(e));
    }
  };
  return <Button onPress={handleSignIn} title="Sign in with GitHub" />;
}
