import { useTheme } from '@/shared/ui/theme';
import { V, VFont } from '@/shared/ui/theme/victorianTokens';
import { useWriteCount, type WriteScope } from '@/lib/repositories/writeCounter';
import React, { Children, createContext, isValidElement, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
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
import {
  interpolateIndicator,
  TabHeaderLayout,
} from '@/shared/ui/components/swipeableTabsUtils';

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
  children: React.ReactNode;
  width?: number;
};

function LazyTab({ visible, children, width }: LazyTabProps) {
  const [hasMounted, setHasMounted] = useState(visible);

  useEffect(() => {
    if (visible && !hasMounted) {
      setHasMounted(true);
    }
  }, [visible, hasMounted]);

  return (
    <View style={[styles.lazyTab, width ? { width } : undefined]}>
      {hasMounted ? children : null}
    </View>
  );
}

// ─── Main SwipeableTabs Component ────────────────────────────────────────────

type SwipeableTabsProps = {
  children: React.ReactNode;
  initialIndex?: number;
  onChangeTab?: (index: number) => void;
  containerStyle?: StyleProp<ViewStyle>;
  tabBarContainerStyle?: StyleProp<ViewStyle>;
  waitFor?: React.RefObject<any>[];
  /** Finance keeps its dashboard mounted while the first layout is measured. */
  financeCompatibility?: boolean;
  /** Opt out of the default adjacent-tab preload while retaining visited tabs. */
  activeOnly?: boolean;
};

// TabHeaderLayout is imported from swipeableTabsUtils

function SwipeableTabsMain({
  children,
  initialIndex = 0,
  onChangeTab,
  containerStyle,
  tabBarContainerStyle,
  waitFor,
  financeCompatibility = false,
  activeOnly = false,
}: SwipeableTabsProps) {
  const { themeName, colors } = useTheme();
  const isModern = themeName === 'modern';

  const childrenArray = Children.toArray(children);
  const screens = childrenArray.filter(
    (child) =>
      isValidElement(child) &&
      (child.type as any).displayName === 'SwipeableTabs.Screen'
  ) as React.ReactElement<SwipeableTabsScreenProps>[];

  const totalTabs = screens.length;

  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const activeIndexRef = useRef(activeIndex);
  const [tabRefreshKey, setTabRefreshKey] = useState(0);
  const tabContextValue = useMemo(() => ({ refreshKey: tabRefreshKey }), [tabRefreshKey]);
  const isFirstMount = useRef(true);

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
  const layoutsShared = useSharedValue<TabHeaderLayout[]>([]);

  // Update Reanimated shared value when layout finishes measuring
  useEffect(() => {
    if (layouts.length === totalTabs && layouts.every(Boolean)) {
      layoutsShared.value = layouts;
    }
  }, [layouts, totalTabs, layoutsShared]);

  // Track scroll position of the tabs container using a Reanimated shared value
  const scrollX = useSharedValue(initialIndex * containerWidth);
  const containerWidthShared = useSharedValue(containerWidth);

  useEffect(() => {
    containerWidthShared.value = containerWidth;
    // Set scroll position if container is resized / initialized
    scrollX.value = activeIndex * containerWidth;
  }, [containerWidth, activeIndex, containerWidthShared, scrollX]);

  // Preloading sliding window: render current tab + adjacent neighbors
  const [renderedIndices, setRenderedIndices] = useState<number[]>(
    activeOnly
      ? [initialIndex]
      : [initialIndex, initialIndex - 1, initialIndex + 1],
  );

  useEffect(() => {
    setRenderedIndices((prev) => {
      const next = [...prev];
      if (!next.includes(activeIndex)) next.push(activeIndex);
      if (activeOnly) return next;
      if (activeIndex > 0 && !next.includes(activeIndex - 1)) next.push(activeIndex - 1);
      if (activeIndex < totalTabs - 1 && !next.includes(activeIndex + 1)) {
        next.push(activeIndex + 1);
      }
      return next;
    });
  }, [activeIndex, totalTabs, activeOnly]);

  const screensScrollRef = useRef<ScrollView>(null);
  const headerScrollRef = useRef<ScrollView>(null);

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

  // Reanimated style for the sliding indicator
  const indicatorStyle = useAnimatedStyle(() => {
    const layoutsVal = layoutsShared.value;
    const w = containerWidthShared.value;
    const scrollXVal = scrollX.value;

    const res = interpolateIndicator(scrollXVal, w, layoutsVal);

    return {
      transform: [{ translateX: res.x }],
      width: res.width,
      opacity: res.opacity,
    };
  });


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
        style={[
          isModern ? mStyles.tabBarContainer : vStyles.tabBarContainer,
          {
            borderColor: isModern ? colors.border : V.gold,
            backgroundColor: isModern ? colors.background : 'rgba(245, 242, 235, 0.55)',
          },
          tabBarContainerStyle,
        ]}
        onLayout={(e) => setHeaderWidth(e.nativeEvent.layout.width)}
        accessibilityRole="tablist"
      >
        {/* Animated active-tab sliding indicator line (outside ScrollView to avoid coordinate mismatch) */}
        {layouts.length === totalTabs && (
          <Animated.View
            style={[
              isModern ? mStyles.indicator : vStyles.indicator,
              { backgroundColor: isModern ? colors.primary : undefined },
              indicatorStyle,
            ]}
            testID="tab-indicator"
          />
        )}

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
                style={[
                  isModern ? mStyles.tabButton : vStyles.tabButton,
                  !isModern && isActive && vStyles.tabButtonActive,
                ]}
                activeOpacity={isModern ? 0.7 : 0.85}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}
                accessibilityLabel={screen.props.title}
              >
                <Text
                  style={[
                    isModern ? mStyles.tabText : vStyles.tabText,
                    {
                      color: isModern
                        ? isActive
                          ? colors.primary
                          : colors.subtext
                        : isActive
                          ? V.text
                          : V.textMuted,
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
               width={containerWidth}
            >
              <SwipeableTabContext.Provider value={tabContextValue}>
                {screen.props.children}
              </SwipeableTabContext.Provider>
            </LazyTab>
          ))}
        </AnimatedGHSWScrollView>
      ) : financeCompatibility ? (
        <View style={styles.screensScrollView}>
          <LazyTab visible={renderedIndices.includes(activeIndex)} width={undefined}>
            <SwipeableTabContext.Provider value={tabContextValue}>
              {screens[activeIndex]?.props.children}
            </SwipeableTabContext.Provider>
          </LazyTab>
        </View>
      ) : (
        <View style={styles.screensScrollView} />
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
  tabText: {
    fontSize: 14,
    includeFontPadding: false,
    letterSpacing: 0.3,
  },
  indicator: {
    position: 'absolute',
    bottom: 0,
    height: 3,
    borderRadius: 1.5,
    zIndex: 2,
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
    borderBottomColor: 'rgba(237, 232, 220, 0.55)', // hide/overlap indicator or frame border line
  },
  tabText: {
    fontSize: 16,
    includeFontPadding: false,
    ...VFont.label,
  },
  indicator: {
    position: 'absolute',
    bottom: -1,
    height: 4,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: V.goldDark,
    backgroundColor: V.gold,
    zIndex: 1,
  },
});

export const SwipeableTabs = Object.assign(SwipeableTabsMain, {
  Screen: SwipeableTabsScreen,
});
