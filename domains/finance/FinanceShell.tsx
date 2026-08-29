import { FinanceScopeProvider } from '@/domains/finance/context/FinanceScopeProvider';
import { t } from '@/i18n';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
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

const persistentTabs = [
  { path: '/finance', Screen: ResumenMovimientosScreen, contextLabel: 'finance.dashboard' },
  { path: '/finance/budget', Screen: BudgetScreen, contextLabel: 'finance.budget_title' },
  { path: '/finance/wealth', Screen: WealthScreen, contextLabel: 'wealth.title' },
  { path: '/finance/recurrentes', Screen: RecurrentesScreen, contextLabel: 'finance.recurring' },
  { path: '/finance/configuration', Screen: ConfigurationScreen, contextLabel: 'finance.configuration' },
] as const;

function PersistentFinanceTabs({ pathname }: { pathname: string }) {
  const [visitedPaths, setVisitedPaths] = useState(() => new Set([pathname]));

  useEffect(() => {
    setVisitedPaths((visited) => {
      if (visited.has(pathname)) return visited;
      return new Set(visited).add(pathname);
    });
  }, [pathname]);

  const activeIndex = persistentTabs.findIndex((tab) => tab.path === pathname);
  const preloadedPaths = new Set(visitedPaths);
  for (const index of [activeIndex - 1, activeIndex + 1]) {
    if (index >= 0 && index < persistentTabs.length) {
      preloadedPaths.add(persistentTabs[index].path);
    }
  }

  return (
    <View style={{ flex: 1 }}>
      {persistentTabs.map(({ path, Screen, contextLabel }) => {
        if (!preloadedPaths.has(path)) return null;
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

  if (isFinancePersistentTabPath(pathname)) {
    return <PersistentFinanceTabs pathname={normalizeFinancePath(pathname)} />;
  }

  return isFinanceSecondaryPath(pathname) ? <Slot /> : null;
}

export function FinanceShell() {
  const marked = useRef(false)
  useEffect(() => { if (!marked.current) { marked.current = true; markPerformanceOnce('finance.route-mounted') } }, [])
  return (
    <FinanceScopeProvider>
      <FinanceRouteContent />
    </FinanceScopeProvider>
  );
}
