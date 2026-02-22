import { useAuthActions } from "@convex-dev/auth/react";
import { makeRedirectUri } from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import { Alert, Button, Platform } from "react-native";

WebBrowser.maybeCompleteAuthSession();

const redirectTo = makeRedirectUri({ scheme: "recuerdos" });

export default function SignIn() {
  const { signIn } = useAuthActions();
  const handleSignIn = async () => {
    try {
      const { redirect } = await signIn("github", { redirectTo });
      if (Platform.OS === "web") {
        return;
      }
      if (!redirect) {
        throw new Error("No redirect URL returned from signIn");
      }
      const result = await WebBrowser.openAuthSessionAsync(
        redirect.toString(),
        redirectTo
      );
      if (result.type === "success") {
        const { url } = result;
        const code = new URL(url).searchParams.get("code");
        if (!code) {
          throw new Error("No code found in callback URL");
        }
        await signIn("github", { code });
      }
    } catch (e) {
      Alert.alert("Sign in failed", String(e));
    }
  };
  return <Button onPress={handleSignIn} title="Sign in with GitHub" />;
}
