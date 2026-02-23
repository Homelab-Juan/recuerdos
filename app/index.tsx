import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import React, { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from 'react-native-safe-area-context';
import Routines from "./Routines";
import SignIn from "./SignIn";
import SignOut from "./SignOut";
import Workouts from "./Workouts";

// Architecture note:
// selectedRoutineId is NO LONGER lifted to this root component.
// Each tab manages its own scoped state independently — this prevents the
// Workouts tab from re-rendering every time the Routines library changes a
// selected routine, and vice versa.
//
// The shared data contract is now the calendar: Workouts navigates days and
// reads assignments; Routines manages the exercise templates.

type Tab = 'workouts' | 'routines';

function TabBar({ active, onChange }: { active: Tab; onChange: (t: Tab) => void }) {
  return (
    <View style={styles.tabBar}>
      <TouchableOpacity
        style={[styles.tabBarBtn, active === 'workouts' && styles.tabBarBtnActive]}
        onPress={() => onChange('workouts')}
      >
        <Text style={[styles.tabBarLabel, active === 'workouts' && styles.tabBarLabelActive]}>
          🏋️ Entreno
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.tabBarBtn, active === 'routines' && styles.tabBarBtnActive]}
        onPress={() => onChange('routines')}
      >
        <Text style={[styles.tabBarLabel, active === 'routines' && styles.tabBarLabelActive]}>
          📋 Rutinas
        </Text>
      </TouchableOpacity>
    </View>
  );
}

function AuthenticatedApp() {
  const [tab, setTab] = useState<Tab>('workouts');

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.topBar}>
        <SignOut />
      </View>
      <View style={styles.content}>
        {/* Keep both trees mounted but hidden so state is preserved on tab switch */}
        <View style={[styles.screen, tab !== 'workouts' && styles.hidden]}>
          <Workouts />
        </View>
        <View style={[styles.screen, tab !== 'routines' && styles.hidden]}>
          <Routines />
        </View>
      </View>
      <TabBar active={tab} onChange={setTab} />
    </SafeAreaView>
  );
}

export function App() {
  return (
    <>
      <AuthLoading>
        <View style={styles.center}>
          <Text>Cargando…</Text>
        </View>
      </AuthLoading>
      <Unauthenticated>
        <SafeAreaView style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <SignIn />
        </SafeAreaView>
      </Unauthenticated>
      <Authenticated>
        <AuthenticatedApp />
      </Authenticated>
    </>
  );
}

export default App;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f5f5f5' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  topBar: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 12, paddingTop: 4 },
  content: { flex: 1 },
  screen: { flex: 1 },
  hidden: { display: 'none' },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#eee',
  },
  tabBarBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
  },
  tabBarBtnActive: {
    borderTopWidth: 2,
    borderTopColor: '#4F46E5',
  },
  tabBarLabel: { fontSize: 14, color: '#888' },
  tabBarLabelActive: { color: '#4F46E5', fontWeight: '700' },
});
