import { useAuthActions } from "@convex-dev/auth/react";
import { makeRedirectUri } from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import { Alert, Button, Platform } from "react-native";

WebBrowser.maybeCompleteAuthSession();

const redirectTo = makeRedirectUri({ scheme: "recuerdos" });

export default function SignIn() {
  const { signIn } = useAuthActions();
  const handleSignIn = async () => {
    Alert.alert("Step 1", `Button pressed.\nredirectTo: ${redirectTo}\nPlatform: ${Platform.OS}`);
    try {
      const convexUrl = process.env.EXPO_PUBLIC_CONVEX_URL;
      Alert.alert("Step 2", `Calling signIn('github')...\nEXPO_PUBLIC_CONVEX_URL: ${convexUrl ?? "UNDEFINED"}`);
      const result0 = await Promise.race([
        signIn("github", { redirectTo }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`signIn timed out after 10s. CONVEX_URL=${convexUrl ?? "UNDEFINED"}`)), 10000)
        ),
      ]);
      const { redirect } = result0;
      Alert.alert("Step 3", `signIn returned.\nredirect: ${redirect ? redirect.toString() : "null/undefined"}\nKeys: ${Object.keys(result0).join(", ")}`);

      if (Platform.OS === "web") {
        Alert.alert("Step 4", "Platform is web, returning early.");
        return;
      }
      if (!redirect) {
        throw new Error(`No redirect URL returned from signIn. Full result: ${JSON.stringify(result0)}`);
      }

      Alert.alert("Step 5", `Opening WebBrowser...\nURL: ${redirect.toString()}\nRedirectTo: ${redirectTo}`);
      const result = await WebBrowser.openAuthSessionAsync(
        redirect.toString(),
        redirectTo
      );
      Alert.alert("Step 6", `WebBrowser result type: ${result.type}\nFull result: ${JSON.stringify(result)}`);

      if (result.type === "success") {
        const { url } = result;
        Alert.alert("Step 7", `Callback URL: ${url}`);
        const code = new URL(url).searchParams.get("code");
        if (!code) {
          throw new Error(`No code found in callback URL: ${url}`);
        }
        Alert.alert("Step 8", `Got code, calling signIn with code...`);
        await signIn("github", { code });
        Alert.alert("Step 9", "Sign in complete!");
      } else {
        Alert.alert("Step 7 (no success)", `WebBrowser did not return success.\nType: ${result.type}`);
      }
    } catch (e) {
      Alert.alert("Sign in failed", String(e));
    }
  };
  return <Button onPress={handleSignIn} title="Sign in with GitHub" />;
}
