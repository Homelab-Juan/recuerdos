import { t } from '@/i18n';
import { WORKOUT_NAV_ITEMS } from '@/domains/workouts/constants/navItems';
import { Chip } from '@/shared/ui/components/Chip';
import { ScrollableNav } from '@/shared/ui/components/ScrollableNav';
import { useTheme } from '@/shared/ui/theme';
import { usePathname, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

function isChipActive(itemHref: string, pathname: string): boolean {
  if (pathname === itemHref) return true;
  const trailingSlash = `${itemHref}/`;
  return pathname.startsWith(trailingSlash) && itemHref.split('/').length > 2;
}

export function WorkoutSectionChips() {
  const pathname = usePathname();
  const router = useRouter();
  // useTheme remainder: themeName branch is structural (picks which surface
  // the fade matches); fadeColor is a string prop for ScrollableNav's edge
  // fade, not a className-able element.
  const { colors, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';
  const fadeColor = isModern ? colors.background : colors.card;

  return (
    <View style={styles.wrapper}>
      <ScrollableNav contentStyle={styles.contentRow} fadeColor={fadeColor}>
        {WORKOUT_NAV_ITEMS.map((item) => {
          const active = isChipActive(item.href, pathname);
          return (
            <Chip
              key={item.href}
              selected={active}
              onPress={() => {
                if (!active) router.push(item.href as any);
              }}
              accessibilityRole="button"
              accessibilityLabel={t(item.label)}
              accessibilityState={{ selected: active }}
              {...({ 'aria-current': active ? 'page' : undefined } as const)}
            >
              {t(item.label)}
            </Chip>
          );
        })}
      </ScrollableNav>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
});
