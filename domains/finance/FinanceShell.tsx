import { FinanceScopeProvider } from '@/domains/finance/context/FinanceScopeProvider';
import { FinanceSectionChips } from '@/domains/finance/components/FinanceSectionChips';
import { t } from '@/i18n';
import { useEffect, useRef, useState } from 'react';
import { InteractionManager, View } from 'react-native';
import { Slot } from 'expo-router';
import { RouteErrorBoundary } from '@/shared/ui/components/RouteErrorBoundary';
import {
  isFinancePersistentTabPath,
  isFinanceSecondaryPath,
  normalizeFinancePath,
} from './constants/tabRoutes';
import { usePathname } from 'expo-router';
import { BudgetScreen } from './screens/BudgetScreen';
import { ConfigurationScreen } from './screens/ConfigurationScreen';
import { RecurrentesScreen } from './screens/RecurrentesScreen';
import { ResumenMovimientosScreen } from './screens/ResumenMovimientosScreen';
import { WealthScreen } from './screens/WealthScreen';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';
import { queryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime';
import { useCurrentUserId } from '@/lib/auth';
import { defaultMonthKey } from './hooks/useFinanceDashboard';
import { createBudgetTreePrewarmJob } from './hooks/useBudgetTree';
import { createPlanningPrewarmJobs } from './hooks/useFinanceScreenData';
import { createWealthManagementPrewarmJob } from './hooks/useWealthManagement';
import { createVisibleAccountsPrewarmJob } from './hooks/useFinanceSharing';
import { useActiveBudgetRow } from './hooks/useBudgets';

function createNextRouteWarmJobs(pathname: string, userId: string, activeBudgetId?: string): QueryPrewarmJob[] {
  switch (pathname) {
    case '/finance':
      return activeBudgetId ? [createBudgetTreePrewarmJob(userId, defaultMonthKey(), activeBudgetId)] : [];
    case '/finance/budget':
      return [createWealthManagementPrewarmJob(userId)];
    case '/finance/wealth':
      return createPlanningPrewarmJobs(userId);
    case '/finance/recurrentes':
      return [createVisibleAccountsPrewarmJob(userId)];
    default:
      return [];
  }
}

const persistentTabs = [
  { path: '/finance', Screen: ResumenMovimientosScreen, contextLabel: 'finance.dashboard' },
  { path: '/finance/budget', Screen: BudgetScreen, contextLabel: 'finance.budget_title' },
  { path: '/finance/wealth', Screen: WealthScreen, contextLabel: 'wealth.title' },
  { path: '/finance/recurrentes', Screen: RecurrentesScreen, contextLabel: 'finance.recurring' },
  { path: '/finance/configuration', Screen: ConfigurationScreen, contextLabel: 'finance.configuration' },
] as const;

function PersistentFinanceTabs({ pathname }: { pathname: string }) {
  const [mountedPaths, setMountedPaths] = useState(() => new Set([pathname]));

  useEffect(() => {
    // This records identity after the visible route has rendered. It does not
    // mount a hidden screen or start a route's SQLite loaders.
    const task = InteractionManager.runAfterInteractions(() => {
      setMountedPaths((mounted) => {
        if (mounted.has(pathname)) return mounted;
        const nextMounted = new Set(mounted);
        nextMounted.add(pathname);
        return nextMounted;
      });
    });
    return () => task.cancel();
  }, [pathname]);

  return (
    <View style={{ flex: 1 }}>
      {persistentTabs.map(({ path, Screen, contextLabel }) => {
        // Do not mount an invisible route to make its hooks perform reads.
        // Finance hooks own the runtime loaders and keys, so a shell-level
        // prewarm would have to duplicate that contract. Until those loaders
        // are exposed through a shared route-warm registry, mounting only the
        // selected route is the safe bounded policy: it avoids starting all
        // adjacent SQLite work and keeps route changes from competing with
        // the visible screen for the emulator's frame budget.
        if (!mountedPaths.has(path) && path !== pathname) return null;
        return (
          <View key={path} style={{ flex: 1, display: pathname === path ? 'flex' : 'none' }}>
            <RouteErrorBoundary contextLabel={t(contextLabel)}>
              <Screen />
            </RouteErrorBoundary>
          </View>
        );
      })}
    </View>
  );
}

function FinanceRouteContent() {
  const pathname = usePathname();
  const persistentTab = isFinancePersistentTabPath(pathname);

  return (
    <View style={{ flex: 1 }}>
      {/* The Slot navigator must stay mounted while the shell lives: unmounting
          it during a secondary <-> persistent transition makes expo-router
          rewrite the URL to the parent route and can loop
          ("Maximum update depth exceeded"). Hide it instead. */}
      <View
        style={{
          flex: 1,
          display: persistentTab || !isFinanceSecondaryPath(pathname) ? 'none' : 'flex',
        }}
      >
        <Slot />
      </View>
      {persistentTab ? <PersistentFinanceTabs pathname={normalizeFinancePath(pathname)} /> : null}
    </View>
  );
}

export function FinanceShell() {
  const userId = useCurrentUserId();
  const { active } = useActiveBudgetRow();
  const pathname = normalizeFinancePath(usePathname());
  const warmGeneration = useRef(0);
  useEffect(() => {
    const generation = ++warmGeneration.current;
    if (!userId || !isFinancePersistentTabPath(pathname)) return;
    const task = InteractionManager.runAfterInteractions(() => {
      if (generation !== warmGeneration.current) return;
      const jobs = createNextRouteWarmJobs(pathname, userId, active?._id);
      void queryRuntime.prewarm(jobs, { concurrency: 1 });
    });
    return () => task.cancel();
  }, [active?._id, pathname, userId]);
  const marked = useRef(false)
  useEffect(() => { if (!marked.current) { marked.current = true; markPerformanceOnce('finance.route-mounted') } }, [])
  return (
    <FinanceScopeProvider>
      <View style={{ flex: 1 }}>
        <FinanceSectionChips />
        <View style={{ flex: 1 }}>
          <FinanceRouteContent />
        </View>
      </View>
    </FinanceScopeProvider>
  );
}
