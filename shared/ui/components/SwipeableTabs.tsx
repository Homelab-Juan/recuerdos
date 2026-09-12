import { useTheme } from '@/shared/ui/theme';
import { V, VFont } from '@/shared/ui/theme/victorianTokens';
import { useWriteCount, type WriteScope } from '@/lib/repositories/writeCounter';
import React, { Children, createContext, isValidElement, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { ScrollView as GHSWScrollView } from 'react-native-gesture-handler';
import { TabHeaderLayout } from '@/shared/ui/components/swipeableTabsUtils';

const AnimatedGHSWScrollView = Animated.createAnimatedComponent(GHSWScrollView);

// ─── Tab Refresh Context ─────────────────────────────────────────────────────

const SwipeableTabContext = createContext<{ refreshKey: number }>({ refreshKey: 0 });

export function useSwipeableTab(scope: WriteScope) {
  const { refreshKey } = useContext(SwipeableTabContext);
  const writeCount = useWriteCount(scope);
  return { refreshKey, writeCount };
}


// ─── SwipeableTabs.Screen Component ──────────────────────────────────────────

export type SwipeableTabsScreenProps = {
  title: string;
  children: React.ReactNode;
};

export function SwipeableTabsScreen({ children }: SwipeableTabsScreenProps) {
  return <>{children}</>;
}
SwipeableTabsScreen.displayName = 'SwipeableTabs.Screen';

// ─── Lazy Tab Wrapper Component ──────────────────────────────────────────────

type LazyTabProps = {
  visible: boolean;
  active: boolean;
  panelId: string;
  tabId: string;
  children: React.ReactNode;
  width?: number;
};

function LazyTab({ visible, active, panelId, tabId, children, width }: LazyTabProps) {
  const [hasMounted, setHasMounted] = useState(visible);
  const containerRef = useRef<View>(null);

  useEffect(() => {
    if (visible && !hasMounted) {
      setHasMounted(true);
    }
  }, [visible, hasMounted]);

  // RNW 0.21 does not map the `inert` prop. Inactive panes stay mounted for
  // swipe retention, so hide them from keyboard/AT with a web-only DOM effect.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = containerRef.current as unknown as HTMLElement | null;
    if (!node || !('inert' in node)) return;
    node.inert = !active;
  }, [active]);

  return (
    <View
      ref={containerRef}
      role="tabpanel"
      id={panelId}
      aria-labelledby={tabId}
      style={[styles.lazyTab, width ? { width } : undefined]}
    >
      {hasMounted ? children : null}
    </View>
  );
}

// ─── Main SwipeableTabs Component ────────────────────────────────────────────

type SwipeableTabsProps = {
  children: React.ReactNode;
  initialIndex?: number;
  /** Controlled active tab index. When set, the pager follows this value. */
  activeIndex?: number;
  onChangeTab?: (index: number) => void;
  containerStyle?: StyleProp<ViewStyle>;
  tabBarContainerStyle?: StyleProp<ViewStyle>;
  waitFor?: React.RefObject<any>[];
};

// TabHeaderLayout is imported from swipeableTabsUtils

function SwipeableTabsMain({
  children,
  initialIndex = 0,
  activeIndex: controlledActiveIndex,
  onChangeTab,
  containerStyle,
  tabBarContainerStyle,
  waitFor,
}: SwipeableTabsProps) {
  // useTheme remainder: themeName structural branch only; victorian V.* tokens
  // are a structural variant, not vars. All modern colors route through the bridge.
  const { themeName } = useTheme();
  const isModern = themeName === 'modern';

  const childrenArray = Children.toArray(children);
  const screens = childrenArray.filter(
    (child) =>
      isValidElement(child) &&
      (child.type as any).displayName === 'SwipeableTabs.Screen'
  ) as React.ReactElement<SwipeableTabsScreenProps>[];

  const totalTabs = screens.length;

  const isControlled = controlledActiveIndex !== undefined;
  const [uncontrolledIndex, setUncontrolledIndex] = useState(initialIndex);
  // Controlled mode lets URL state drive the pager (workstream A); uncontrolled
  // mode keeps the previous local-state behavior unchanged.
  const activeIndex = isControlled
    ? Math.min(Math.max(controlledActiveIndex, 0), Math.max(totalTabs - 1, 0))
    : uncontrolledIndex;
  const activeIndexRef = useRef(activeIndex);

  const setActiveIndex = (index: number) => {
    if (!isControlled) setUncontrolledIndex(index);
  };
  const [tabRefreshKey, setTabRefreshKey] = useState(0);
  const tabContextValue = useMemo(() => ({ refreshKey: tabRefreshKey }), [tabRefreshKey]);
  const isFirstMount = useRef(true);

  const reactId = useId();
  const tabBaseId = useMemo(
    () => `swipeable-tabs-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [reactId],
  );
  const tabId = (index: number) => `${tabBaseId}-tab-${index}`;
  const panelId = (index: number) => `${tabBaseId}-panel-${index}`;

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false;
      return;
    }
    setTabRefreshKey((k) => k + 1);
  }, [activeIndex]);

  const [containerWidth, setContainerWidth] = useState(0);
  const [headerWidth, setHeaderWidth] = useState(0);

  // Measure tab layouts to position the active indicator
  const [layouts, setLayouts] = useState<TabHeaderLayout[]>([]);
  const layoutsRef = useRef<TabHeaderLayout[]>([]);
  // Track scroll position of the tabs container using a Reanimated shared value
  const scrollX = useSharedValue(initialIndex * containerWidth);
  const containerWidthShared = useSharedValue(containerWidth);

  useEffect(() => {
    containerWidthShared.value = containerWidth;
    // Set scroll position if container is resized / initialized
    scrollX.value = activeIndex * containerWidth;
  }, [containerWidth, activeIndex, containerWidthShared, scrollX]);

  // Preload the current page and its neighbours. Visited pages remain mounted
  // so returning to them is instant without doing all tab work at startup.
  const [renderedIndices, setRenderedIndices] = useState<number[]>(() =>
    [initialIndex, initialIndex - 1, initialIndex + 1].filter(
      (index) => index >= 0 && index < totalTabs,
    ),
  );

  useEffect(() => {
    setRenderedIndices((previous) => {
      const next = [...previous];
      for (const index of [activeIndex - 1, activeIndex, activeIndex + 1]) {
        if (index >= 0 && index < totalTabs && !next.includes(index)) next.push(index);
      }
      return next;
    });
  }, [activeIndex, totalTabs]);

  const screensScrollRef = useRef<ScrollView>(null);
  const headerScrollRef = useRef<ScrollView>(null);

  // In controlled mode, external index changes (deep links, Back/Forward)
  // must move the pager, not just the indicator.
  useEffect(() => {
    if (!isControlled || containerWidth <= 0) return;
    screensScrollRef.current?.scrollTo({
      x: activeIndex * containerWidth,
      animated: true,
    });
  }, [isControlled, activeIndex, containerWidth]);

  // Scroll to active tab header in the ScrollView if overflowed
  useEffect(() => {
    const layout = layouts[activeIndex];
    if (layout && headerScrollRef.current && headerWidth > 0) {
      const targetX = layout.x - (headerWidth - layout.width) / 2;
      headerScrollRef.current.scrollTo({
        x: Math.max(0, targetX),
        animated: true,
      });
    }
  }, [activeIndex, layouts, headerWidth]);

  // Sync scroll animation offset with indicator positioning
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollX.value = event.contentOffset.x;
    },
  });

  const handleTabPress = (index: number) => {
    setActiveIndex(index);
    onChangeTab?.(index);
    screensScrollRef.current?.scrollTo({
      x: index * containerWidth,
      animated: true,
    });
  };

  const handleMomentumScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offsetX = event.nativeEvent.contentOffset.x;
    if (containerWidth > 0) {
      const newIndex = Math.round(offsetX / containerWidth);
      if (newIndex !== activeIndexRef.current && newIndex >= 0 && newIndex < totalTabs) {
        setActiveIndex(newIndex);
        onChangeTab?.(newIndex);
      }
    }
  };

  const handleHeaderLayout = (index: number, event: LayoutChangeEvent) => {
    const { x, width } = event.nativeEvent.layout;
    layoutsRef.current[index] = { x, width };
    
    // Check if all active tab layouts are measured
    const measuredCount = layoutsRef.current.filter(Boolean).length;
    if (measuredCount === totalTabs) {
      setLayouts([...layoutsRef.current]);
    }
  };


  // ─── Keyboard tab navigation (web) ───
  // RNW exposes no React Native keyboard events, so wire the ARIA tabs pattern
  // (ArrowLeft/ArrowRight/Home/End) on the tablist DOM node.
  const tabListRef = useRef<View>(null);
  const handleTabPressRef = useRef(handleTabPress);
  useEffect(() => {
    handleTabPressRef.current = handleTabPress;
  });
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = tabListRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tabs = Array.from(node.querySelectorAll<HTMLElement>('[role="tab"]'));
      if (tabs.length === 0) return;
      const target = event.target as Element | null;
      const focusedTab = target?.closest?.('[role="tab"]') ?? document.activeElement;
      const current = focusedTab ? tabs.indexOf(focusedTab as HTMLElement) : -1;
      if (current < 0) return;
      let next = current;
      if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
      else if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      tabs[next]?.focus();
      handleTabPressRef.current(next);
    };
    node.addEventListener('keydown', onKeyDown);
    return () => node.removeEventListener('keydown', onKeyDown);
  }, []);

  if (totalTabs === 0) return null;

  return (
    <View
      style={[styles.container, containerStyle]}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0 && w !== containerWidth) {
          setContainerWidth(w);
        }
      }}
    >
      {/* ─── TAB HEADERS BAR ─── */}
      <View
        ref={tabListRef}
        className={isModern ? 'bg-background border-border' : undefined}
        style={[
          isModern ? mStyles.tabBarContainer : vStyles.tabBarContainer,
          !isModern ? { borderColor: V.gold, backgroundColor: 'rgba(245, 242, 235, 0.55)' } : undefined,
          tabBarContainerStyle,
        ]}
        onLayout={(e) => setHeaderWidth(e.nativeEvent.layout.width)}
        accessibilityRole="tablist"
      >
        {/* Animated active-tab sliding indicator line (outside ScrollView to avoid coordinate mismatch) */}
        <ScrollView
          ref={headerScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[
            styles.headerScrollContent,
            { justifyContent: totalTabs < 4 ? 'space-around' : 'flex-start' },
          ]}
        >
          {screens.map((screen, index) => {
            const isActive = activeIndex === index;
            return (
              <TouchableOpacity
                key={index}
                onLayout={(e) => handleHeaderLayout(index, e)}
                onPress={() => handleTabPress(index)}
                className={isModern && isActive ? 'border-primary' : undefined}
                style={[
                  isModern ? mStyles.tabButton : vStyles.tabButton,
                  isModern && isActive && mStyles.tabButtonActive,
                  !isModern && isActive && vStyles.tabButtonActive,
                ]}
                activeOpacity={isModern ? 0.7 : 0.85}
                accessibilityRole="tab"
                aria-selected={isActive}
                {...({
                  id: tabId(index),
                  'aria-controls': panelId(index),
                  tabIndex: isActive ? 0 : -1,
                } as const)}
                accessibilityLabel={screen.props.title}
              >
                <Text
                  className={isModern ? (isActive ? 'text-primary' : 'text-subtext') : undefined}
                  style={[
                    isModern ? mStyles.tabText : vStyles.tabText,
                    {
                      color: isModern ? undefined : isActive ? V.text : V.textMuted,
                      fontWeight: isModern
                        ? isActive
                          ? '600'
                          : '400'
                        : undefined,
                    },
                  ]}
                >
                  {screen.props.title}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/*
       * ─── TAB SCREENS CAROUSEL ───
       * v1 constraint: horizontal-scroll content inside tabs is NOT supported.
       * Any tab child containing a horizontal scroll view (e.g. a timeline chart)
       * will fight for gestures with this outer pager on Android.
       * If horizontal child scroll is needed in a future version, coordinate
       * with simultaneousHandlers / Gesture.Pan().activeOffsetX() boundaries.
       */}
      {containerWidth > 0 ? (
        <AnimatedGHSWScrollView
          ref={screensScrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onScroll={scrollHandler}
          scrollEventThrottle={16}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          decelerationRate="fast"
          disableIntervalMomentum={true}
          waitFor={waitFor}
          style={styles.screensScrollView}
           contentContainerStyle={{ width: totalTabs * containerWidth }}
        >
          {screens.map((screen, index) => (
            <LazyTab
              key={index}
              visible={renderedIndices.includes(index)}
              active={activeIndex === index}
              panelId={panelId(index)}
              tabId={tabId(index)}
              width={containerWidth}
            >
              <SwipeableTabContext.Provider value={tabContextValue}>
                {screen.props.children}
              </SwipeableTabContext.Provider>
            </LazyTab>
          ))}
        </AnimatedGHSWScrollView>
      ) : (
        <View style={styles.screensScrollView}>
          <LazyTab
            visible={renderedIndices.includes(activeIndex)}
            active
            panelId={panelId(activeIndex)}
            tabId={tabId(activeIndex)}
            width={undefined}
          >
            <SwipeableTabContext.Provider value={tabContextValue}>
              {screens[activeIndex]?.props.children}
            </SwipeableTabContext.Provider>
          </LazyTab>
        </View>
      )}
    </View>
  );
}

// ─── STYLES ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerScrollContent: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  screensScrollView: {
    flex: 1,
  },
  lazyTab: {
    flex: 1,
  },
});

/* ─── Modern Styles ─── */
const mStyles = StyleSheet.create({
  tabBarContainer: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    position: 'relative',
  },
  tabButton: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 90,
  },
  tabButtonActive: {
    borderBottomWidth: 3,
    // borderBottomColor moved to className `border-primary` on the active tab
    // (bridge var --color-primary; resolves old '#8b6b45' arbitrary fallback).
  },
  tabText: {
    fontSize: 14,
    includeFontPadding: false,
    letterSpacing: 0.3,
  },
});

/* ─── Victorian Styles ─── */
const vStyles = StyleSheet.create({
  tabBarContainer: {
    borderBottomWidth: 2,
    position: 'relative',
    paddingTop: 6,
  },
  tabButton: {
    paddingVertical: 12,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopLeftRadius: 6,
    borderTopRightRadius: 6,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    marginBottom: -2, // overlaps the tab bar bottom border
    minWidth: 110,
  },
  tabButtonActive: {
    backgroundColor: 'rgba(237, 232, 220, 0.55)',
    borderColor: V.goldDark,
    borderBottomColor: V.gold,
    borderBottomWidth: 3,
  },
  tabText: {
    fontSize: 16,
    includeFontPadding: false,
    ...VFont.label,
  },
});

export const SwipeableTabs = Object.assign(SwipeableTabsMain, {
  Screen: SwipeableTabsScreen,
});
