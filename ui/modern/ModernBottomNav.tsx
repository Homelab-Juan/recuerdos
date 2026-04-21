import { t } from '@/i18n';
import { useTheme } from '@/ui/theme';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type ModernNavItem = {
  href: string;
  label: string;
};

type ModernBottomNavProps = {
  items: readonly ModernNavItem[];
  activePath: string;
  onPress: (href: string) => void;
};

function isItemActive(itemHref: string, activePath: string): boolean {
  if (activePath === itemHref) return true;
  const trailingSlash = `${itemHref}/`;
  return activePath.startsWith(trailingSlash) && itemHref.split('/').length > 2;
}

export function ModernBottomNav({ items, activePath, onPress }: ModernBottomNavProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.container, { backgroundColor: colors.navbar, borderTopColor: colors.border }]}>
      <View style={[styles.row, { paddingBottom: Math.max(insets.bottom, 12) }]}> 
        {items.map((item) => {
          const isActive = isItemActive(item.href, activePath);

          return (
            <TouchableOpacity
              key={item.href}
              style={styles.tab}
              onPress={() => {
                if (!isActive) {
                  onPress(item.href);
                }
              }}
              disabled={isActive}
              activeOpacity={0.7}
            >
              {isActive && (
                <View
                  style={[
                    styles.indicator,
                    { backgroundColor: colors.primary },
                  ]}
                />
              )}
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                style={[
                  styles.label,
                  {
                    color: isActive ? colors.primary : colors.subtext,
                    fontWeight: isActive ? '600' : '400',
                  },
                ]}
              >
                {t(item.label)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    paddingVertical: 6,
  },
  indicator: {
    position: 'absolute',
    top: 0,
    width: 24,
    height: 3,
    borderRadius: 2,
  },
  label: {
    fontSize: 13,
    textAlign: 'center',
    includeFontPadding: false,
    letterSpacing: 0.3,
  },
});
