/**
 * Home — the app's initial screen.
 *
 * Hierarchy, top to bottom, deliberately unequal so the screen is legible in
 * about two seconds:
 *   1. `TodayBriefing` — the single focal point. One headline, the steps
 *      gauge, then at most four urgency-ordered rows. Accent surface, the
 *      largest type on the screen.
 *   2. `AskBar` — the one primary *action*: a full-width composer plus the
 *      intent catalogue as one-tap suggestions.
 *   3. `DomainTiles` — three equal-weight secondary entries with live state.
 *
 * Nothing else renders. The previous dashboard was a wall of eleven
 * same-weight stat cards; the value of each is now legible from the label
 * alone, and the numbers that survive are the ones that change today.
 *
 * The screen owns no queries and no persistence logic — `useHomeData` composes
 * the per-domain query hooks, and `briefing.ts` owns the ordering rules.
 */
import { useHomeData } from './hooks/useHomeData';
import { AskBar } from './components/AskBar';
import { DomainTiles } from './components/DomainTiles';
import { TodayBriefing } from './components/TodayBriefing';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { Screen } from '@/shared/ui/layout';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { formatDisplayDate } from '@/shared/utils/dateUtils';
// The web bundle's global Tailwind/NativeWind stylesheet. Metro hoists CSS
// imports to the whole bundle, so this import must stay somewhere in the
// routed graph or the var bridge that every `text-*`/`bg-*` class resolves
// against disappears. Historically it lived here; keeping it here is the
// cheapest safe home.
import '../../global.css';

/** Desktop reads badly at full width; the briefing needs a measure, not a marquee. */
const MAX_MEASURE = 1040;

function HomeScreenContent() {
  const router = useRouter();
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;

  const { briefing, briefingRows, tiles, todayKey, isBriefingLoading } = useHomeData();

  return (
    <Screen scrollable safeAreaEdges={['left', 'right']}>
      <View style={[styles.content, isDesktop && styles.contentDesktop]} testID="home-screen">
        <TodayBriefing
          briefing={briefing}
          rows={briefingRows}
          dateLabel={formatDisplayDate(todayKey)}
          isLoading={isBriefingLoading}
          onOpen={(href) => router.push(href as never)}
        />
        <AskBar />
        <DomainTiles tiles={tiles} threeUp={isDesktop} />
      </View>
    </Screen>
  );
}

export function HomeScreen() {
  return (
    <ProtectedRoute>
      <HomeScreenContent />
    </ProtectedRoute>
  );
}

const styles = StyleSheet.create({
  content: { gap: 14 },
  contentDesktop: { width: '100%', maxWidth: MAX_MEASURE, alignSelf: 'center' },
});
