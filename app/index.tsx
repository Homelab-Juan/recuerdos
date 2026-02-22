import { Authenticated, AuthLoading, Unauthenticated, useQuery } from "convex/react";
import React, { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import Routines from "./Routines";
import SignIn from "./SignIn";
import SignOut from "./SignOut";
import Workouts from "./Workouts";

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
  const [selectedRoutineId, setSelectedRoutineId] = useState<Id<'routines'> | null>(null);

  const routinesData = useQuery(api.routines.listAll);
  const routines = useMemo(() => routinesData ?? [], [routinesData]);

  useEffect(() => {
    if (selectedRoutineId === null && routines.length > 0) {
      setSelectedRoutineId(routines[0]._id);
    }
    if (selectedRoutineId !== null && routines.length > 0 && !routines.find(r => r._id === selectedRoutineId)) {
      setSelectedRoutineId(routines[0]._id);
    }
    if (routines.length === 0) setSelectedRoutineId(null);
  }, [routines, selectedRoutineId]);

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.topBar}>
        <SignOut />
      </View>
      <View style={styles.content}>
        {tab === 'workouts'
          ? <Workouts selectedRoutineId={selectedRoutineId} onRoutineChange={setSelectedRoutineId} />
          : <Routines selectedRoutineId={selectedRoutineId} onRoutineChange={setSelectedRoutineId} />
        }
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
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderColor: '#e5e7eb',
    paddingBottom: 4,
  },
  tabBarBtn: { flex: 1, alignItems: 'center', paddingVertical: 10 },
  tabBarBtnActive: { borderTopWidth: 2, borderTopColor: '#4F46E5' },
  tabBarLabel: { fontSize: 14, color: '#9CA3AF' },
  tabBarLabelActive: { color: '#4F46E5', fontWeight: '700' },
});
