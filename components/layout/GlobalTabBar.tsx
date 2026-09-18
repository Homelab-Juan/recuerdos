import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import { V } from '@/shared/ui/theme/victorianTokens';
import { usePathname, useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GLOBAL_TAB_ITEMS } from './globalTabItems';

function isGlobalActive(itemHref: string, pathname: string): boolean {
  if (itemHref === '/') return pathname === '/';
  return pathname === itemHref || pathname.startsWith(`${itemHref}/`);
}

export function GlobalTabBar() {
  const pathname = usePathname();
  const router = useRouter();
  const { colors, themeName } = useTheme();
  const insets = useSafeAreaInsets();
  const isModern = themeName !== 'cupcake';
  const safeBottom = Math.max(insets.bottom, 0);

  const handlePress = (href: string, active: boolean) => {
    if (!active) router.replace(href as any);
  };

  const backgroundColor = isModern ? colors.navbar : V.creamLight;
  const borderTopColor = isModern ? colors.border : V.gold;

  return (
    <View
      role="navigation"
      aria-label={t('accessibility.primary_navigation')}
      style={[
        styles.container,
        {
          backgroundColor,
          borderTopColor,
          paddingBottom: safeBottom,
        },
      ]}
    >
      <View style={styles.tabRow}>
        {GLOBAL_TAB_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isGlobalActive(item.href, pathname);
          const iconColor = active ? colors.primary : colors.subtext;
          const labelColor = active ? colors.primary : colors.subtext;
          // Victorian uses themed text but still active primary
          const victorianLabelColor = active ? V.text : V.textMuted;
          const victorianIconColor = active ? V.text : V.textMuted;

          return (
            <TouchableOpacity
              key={item.href}
              style={styles.tab}
              onPress={() => handlePress(item.href, active)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={t(item.labelKey)}
              accessibilityState={{ selected: active }}
              {...({ 'aria-current': active ? 'page' : undefined } as const)}
            >
              <View style={styles.tabInner}>
                <Icon size={20} color={isModern ? iconColor : active ? victorianIconColor : V.textMuted} />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.label,
                    { color: isModern ? labelColor : victorianLabelColor },
                    active && styles.labelActive,
                  ]}
                >
                  {t(item.labelKey)}
                </Text>
              </View>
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
  tabRow: {
    flexDirection: 'row',
    height: 56,
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: 56,
  },
  tabInner: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: '500',
    textAlign: 'center',
    includeFontPadding: false,
  },
  labelActive: {
    fontWeight: '600',
  },
});
