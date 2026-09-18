import { t } from '@/i18n';
import { ScrollableNav } from '@/shared/ui/components/ScrollableNav';
import { useTheme } from '@/shared/ui/theme';
import { V, VDepth, VFont } from '@/shared/ui/theme/victorianTokens';
import React from 'react';
import {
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

type ScrollableProps = {
  scrollable: boolean;
  children: React.ReactNode;
  contentStyle: any;
  fadeColor: string;
};

function Scrollable({ scrollable, children, contentStyle, fadeColor }: ScrollableProps) {
  if (!scrollable) {
    return <View style={contentStyle}>{children}</View>;
  }
  return (
    <ScrollableNav contentStyle={contentStyle} fadeColor={fadeColor}>
      {children}
    </ScrollableNav>
  );
}

export function BottomNav({ items, activePath, onPress }: BottomNavProps) {
  // useTheme remainder: fadeColor is a string prop to ScrollableNav (cannot be
  // className); V.* victorian tokens are a structural variant, not vars.
  const { colors, themeName } = useTheme();
  const insets = useSafeAreaInsets();
  const isModern = themeName !== 'cupcake';
  const safeBottom = Math.max(insets.bottom, 12);
  const fadeColor = isModern ? colors.navbar : V.creamLight;
  const scrollable = items.length > 2;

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
          <View className="bg-primary" style={[mStyles.indicator]} />
        )}
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.82}
          className={active ? 'text-primary' : 'text-subtext'}
          style={[
            mStyles.label,
            {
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

  /* ─── Modern layout ─── */
  if (isModern) {
    return (
      <View
        className="bg-navbar border-border"
        style={[
          mStyles.container,
        ]}
      >
        <View style={[mStyles.contentWrapper, { paddingBottom: safeBottom }]}>
          <Scrollable scrollable={scrollable} contentStyle={mStyles.contentRow} fadeColor={fadeColor}>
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
        <Scrollable scrollable={scrollable} contentStyle={vStyles.navRow} fadeColor={fadeColor}>
          {items.map(renderVictorianTab)}
        </Scrollable>
      </View>

      {/* Base molding */}
      <View style={vStyles.baseMolding} />
    </View>
  );
}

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
