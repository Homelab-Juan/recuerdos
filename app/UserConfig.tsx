import { useQuery } from "convex/react";
import * as WebBrowser from "expo-web-browser";
import { Image, StyleSheet, Text, View } from "react-native";
import { api } from "../convex/_generated/api";
import { t } from "../src/i18n";

WebBrowser.maybeCompleteAuthSession();
 
export default function UserConfig() {
  const user = useQuery(api.users.viewer);
  
  if (!user) {
    return (
      <View style={styles.container}>
        <Text>{t("user.loading_info")}</Text>
      </View>
    );
  }
  
  return (
    <View style={styles.container}>
      {user.image && (
        <Image 
          source={{ uri: user.image }} 
          style={styles.avatar}
        />
      )}
      <Text style={styles.greeting}>{t("user.greeting")} {user.name}!</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    marginBottom: 10,
  },
  greeting: {
    fontSize: 24,
    fontWeight: 'bold',
  },
});
