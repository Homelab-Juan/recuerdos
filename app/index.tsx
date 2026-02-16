import { Authenticated, AuthLoading, Unauthenticated, useQuery } from "convex/react";
import { Text, View, Image, StyleSheet } from "react-native";
import SignIn from "./SignIn";
import SignOut from "./SignOut";
import { api } from "../convex/_generated/api";
 
export function App() {
  return (
    <>
      <AuthLoading>
        <View>
          <Text>Loading...</Text>
        </View>
      </AuthLoading>
      <Unauthenticated>
        <SignIn />
      </Unauthenticated>
      <Authenticated>
        <SignOut />
        <Content />
      </Authenticated>
    </>
  );
}
 
function Content() {
  const user = useQuery(api.users.viewer);
  
  if (!user) {
    return (
      <View style={styles.container}>
        <Text>Loading user info...</Text>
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
      <Text style={styles.greeting}>Hi {user.name}!</Text>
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

export default App;
