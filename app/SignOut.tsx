import { useAuthActions } from "@convex-dev/auth/react";
import { Button } from "react-native";
 
export default function SignOut() {
  const { signOut } = useAuthActions();
  return <Button onPress={() => void signOut()} title="Sign out" />;
}
