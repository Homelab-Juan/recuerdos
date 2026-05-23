import { t } from '@/i18n';
import { useTheme } from '@/ui/theme';
import { V, VDepth, VFont } from '@/ui/theme/victorianTokens';
import React, { useRef, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type NavItem = {
  href: string;
  label: string;
};

type BottomNavProps = {
  items: readonly NavItem[];
  activePath: string;
  onPress: (href: string) => void;
};

function isItemActive(itemHref: string, activePath: string): boolean {
  if (activePath === itemHref) return true;
  const trailingSlash = `${itemHref}/`;
  return activePath.startsWith(trailingSlash) && itemHref.split('/').length > 2;
}

export function BottomNav({ items, activePath, onPress }: BottomNavProps) {
  const { colors, themeName } = useTheme();
  const insets = useSafeAreaInsets();
  const isModern = themeName === 'modern';
  const safeBottom = Math.max(insets.bottom, 12);
  const scrollable = items.length > 2;

  const scrollRef = useRef<ScrollView>(null);
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);

  const handleScroll = (event: any) => {
    const offsetX = event.nativeEvent.contentOffset.x;
    setShowLeftArrow(offsetX > 5);
    setShowRightArrow(offsetX < contentWidth - containerWidth - 5);
  };

  const handleContentSizeChange = (w: number) => {
    setContentWidth(w);
    setShowRightArrow(w > containerWidth + 5);
  };

  const scrollLeft = () => {
    scrollRef.current?.scrollTo({
      x: Math.max(0, (scrollRef.current as any)?.contentOffset?.x ?? 0) - containerWidth * 0.5,
      animated: true,
    });
  };

  const scrollRight = () => {
    scrollRef.current?.scrollTo({
      x: ((scrollRef.current as any)?.contentOffset?.x ?? 0) + containerWidth * 0.5,
      animated: true,
    });
  };

  const handlePress = (href: string, active: boolean) => {
    if (!active) onPress(href);
  };

  /* ─── Modern tab ─── */
  const renderModernTab = (item: NavItem) => {
    const active = isItemActive(item.href, activePath);
    return (
      <TouchableOpacity
        key={item.href}
        style={mStyles.tab}
        onPress={() => handlePress(item.href, active)}
        disabled={active}
        activeOpacity={0.7}
      >
        {active && (
          <View style={[mStyles.indicator, { backgroundColor: colors.primary }]} />
        )}
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.82}
          style={[
            mStyles.label,
            {
              color: active ? colors.primary : colors.subtext,
              fontWeight: active ? '600' : '400',
            },
          ]}
        >
          {t(item.label)}
        </Text>
      </TouchableOpacity>
    );
  };

  /* ─── Victorian tab ─── */
  const renderVictorianTab = (item: NavItem) => {
    const active = isItemActive(item.href, activePath);
    return (
      <View key={item.href} style={vStyles.panelOuter}>
        <View style={vStyles.panelMiddle}>
          <View style={vStyles.panelInner}>
            <TouchableOpacity
              style={vStyles.tab}
              onPress={() => handlePress(item.href, active)}
              disabled={active}
              activeOpacity={0.85}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                style={[
                  vStyles.label,
                  { color: active ? V.text : V.textMuted },
                ]}
              >
                {t(item.label)}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  };

  /* ─── Scrollable wrapper with arrows ─── */
  const Scrollable = ({
    children,
    contentStyle,
  }: {
    children: React.ReactNode;
    contentStyle: any;
  }) => {
    if (!scrollable) {
      return <View style={contentStyle}>{children}</View>;
    }

    return (
      <View
        style={styles.scrollContainer}
        onLayout={(e) => setContainerWidth(e.nativeEvent.layout.width)}
      >
        {showLeftArrow && (
          <TouchableOpacity style={styles.arrowButton} onPress={scrollLeft}>
            <Text style={styles.arrowText}>‹</Text>
          </TouchableOpacity>
        )}

        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          onScroll={handleScroll}
          onContentSizeChange={handleContentSizeChange}
          scrollEventThrottle={16}
          contentContainerStyle={contentStyle}
        >
          {children}
        </ScrollView>

        {showRightArrow && (
          <TouchableOpacity style={styles.arrowButton} onPress={scrollRight}>
            <Text style={styles.arrowText}>›</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  /* ─── Modern layout ─── */
  if (isModern) {
    return (
      <View
        style={[
          mStyles.container,
          {
            backgroundColor: colors.navbar,
            borderTopColor: colors.border,
          },
        ]}
      >
        <View style={[mStyles.contentWrapper, { paddingBottom: safeBottom }]}>
          <Scrollable contentStyle={mStyles.contentRow}>
            {items.map(renderModernTab)}
          </Scrollable>
        </View>
      </View>
    );
  }

  /* ─── Victorian layout ─── */
  return (
    <View style={vStyles.container}>
      {/* Decorative top rail */}
      <View style={vStyles.topRail}>
        <View style={vStyles.railDark} />
        <View style={vStyles.railLight} />
        <View style={vStyles.railDark} />
      </View>

      {/* Tabs */}
      <View style={{ paddingBottom: safeBottom }}>
        <Scrollable contentStyle={vStyles.navRow}>
          {items.map(renderVictorianTab)}
        </Scrollable>
      </View>

      {/* Base molding */}
      <View style={vStyles.baseMolding} />
    </View>
  );
}

/* ──────────────────────────────
   Shared scrollable styles
   ────────────────────────────── */
const styles = StyleSheet.create({
  scrollContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  arrowButton: {
    width: 32,
    height: 52,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 1,
  },
  arrowText: {
    fontSize: 24,
    fontWeight: 'bold',
  },
});

/* ──────────────────────────────
   Modern styles
   ────────────────────────────── */
const mStyles = StyleSheet.create({
  container: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  contentWrapper: {
    paddingTop: 2,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    paddingVertical: 8,
    minWidth: 100,
  },
  indicator: {
    position: 'absolute',
    top: 0,
    left: '50%',
    marginLeft: -12,
    width: 24,
    height: 3,
    borderRadius: 2,
  },
  label: {
    fontSize: 14,
    textAlign: 'center',
    includeFontPadding: false,
    letterSpacing: 0.3,
  },
});

/* ──────────────────────────────
   Victorian styles
   ────────────────────────────── */
const vStyles = StyleSheet.create({
  container: {
    backgroundColor: V.creamLight,
    borderTopWidth: 2,
    borderTopColor: V.gold,
  },
  topRail: {
    height: 8,
  },
  railDark: {
    height: 3,
    backgroundColor: V.goldDark,
  },
  railLight: {
    height: 2,
    backgroundColor: V.creamLight,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
  },
  panelOuter: {
    flex: 1,
    borderWidth: VDepth.outerBorder,
    borderColor: V.goldDark,
    borderRadius: 4,
    padding: 3,
    minHeight: 64,
    minWidth: 150,
    backgroundColor: V.creamDark,
  },
  panelMiddle: {
    flex: 1,
    borderWidth: VDepth.midBorder,
    borderColor: V.gold,
    borderRadius: 3,
    padding: 3,
  },
  panelInner: {
    flex: 1,
    backgroundColor: V.cream,
    borderRadius: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 16,
    textAlign: 'center',
    includeFontPadding: false,
    ...VFont.label,
  },
  baseMolding: {
    height: 8,
    backgroundColor: V.goldDark,
    opacity: 0.4,
  },
});
