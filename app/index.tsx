import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import React, { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from "../src/i18n";
import Health from "./Health";
import HealthHistoryScreen from "./HealthHistoryScreen";
import Routines from "./Routines";
import SignIn from "./SignIn";
import SignOut from "./SignOut";
import Workouts from "./Workouts";

interface QueryErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class QueryErrorBoundary extends React.Component<
  { children: React.ReactNode; label: string },
  QueryErrorBoundaryState
> {
  state: QueryErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): QueryErrorBoundaryState {
    return { hasError: true, error };
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <View style={errorStyles.container}>
          <Text style={errorStyles.title}>{t("app.error_title")} {this.props.label}</Text>
          <Text style={errorStyles.message} numberOfLines={3}>
            {this.state.error?.message ?? t("app.error_unknown")}
          </Text>
          <TouchableOpacity style={errorStyles.button} onPress={this.handleReset}>
            <Text style={errorStyles.buttonText}>{t("common.retry")}</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

const errorStyles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  title: { fontSize: 16, fontWeight: '700', color: '#1f2937', textAlign: 'center' },
  message: { fontSize: 13, color: '#6b7280', textAlign: 'center' },
  button: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    backgroundColor: '#4F46E5',
    borderRadius: 8,
  },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 14 },
});

// Architecture note:
// selectedRoutineId is NO LONGER lifted to this root component.
// Each tab manages its own scoped state independently — this prevents the
// Workouts tab from re-rendering every time the Routines library changes a
// selected routine, and vice versa.
//
// The shared data contract is now the calendar: Workouts navigates days and
// reads assignments; Routines manages the exercise templates.

type Tab = 'workouts' | 'routines' | 'health' | 'health_history';

function TabBar({ active, onChange }: { active: Tab; onChange: (t: Tab) => void }) {
  return (
    <View style={styles.tabBar}>
      <TouchableOpacity
        style={[styles.tabBarBtn, active === 'workouts' && styles.tabBarBtnActive]}
        onPress={() => onChange('workouts')}
      >
        <Text style={[styles.tabBarLabel, active === 'workouts' && styles.tabBarLabelActive]}>
          🏋️ {t("tabs.workouts")}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.tabBarBtn, active === 'routines' && styles.tabBarBtnActive]}
        onPress={() => onChange('routines')}
      >
        <Text style={[styles.tabBarLabel, active === 'routines' && styles.tabBarLabelActive]}>
          📋 {t("tabs.routines")}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.tabBarBtn, active === 'health' && styles.tabBarBtnActive]}
        onPress={() => onChange('health')}
      >
        <Text style={[styles.tabBarLabel, active === 'health' && styles.tabBarLabelActive]}>
          ❤️ {t("tabs.health")}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.tabBarBtn, active === 'health_history' && styles.tabBarBtnActive]}
        onPress={() => onChange('health_history')}
      >
        <Text style={[styles.tabBarLabel, active === 'health_history' && styles.tabBarLabelActive]}>
          📚 {t("tabs.health_history")}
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
        {/* Only mount the active tab so hidden tabs do not hold live subscriptions. */}
        {tab === 'workouts' && (
          <View style={styles.screen}>
            <QueryErrorBoundary label={t("tabs.workouts")}>
              <Workouts />
            </QueryErrorBoundary>
          </View>
        )}
        {tab === 'routines' && (
          <View style={styles.screen}>
            <QueryErrorBoundary label={t("tabs.routines")}>
              <Routines />
            </QueryErrorBoundary>
          </View>
        )}
        {tab === 'health' && (
          <View style={styles.screen}>
            <QueryErrorBoundary label={t("tabs.health")}>
              <Health />
            </QueryErrorBoundary>
          </View>
        )}
        {tab === 'health_history' && (
          <View style={styles.screen}>
            <QueryErrorBoundary label={t("tabs.health_history")}>
              <HealthHistoryScreen />
            </QueryErrorBoundary>
          </View>
        )}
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
          <Text>{t("app.loading")}</Text>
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
