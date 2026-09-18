import { t } from '@/i18n';
import { Body, Caption } from '@/shared/ui/components';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { themes, type ThemeName } from '@/shared/ui/theme/themes';
import { Pressable, View } from 'react-native';

interface ThemeSelectorProps {
  currentTheme: string;
  availableThemes: string[];
  onThemeChange: (theme: string) => void;
}

export function ThemeSelector({ currentTheme, availableThemes, onThemeChange }: ThemeSelectorProps) {
  const { colors } = useTheme();

  return (
    <Stack space={12}>
      {availableThemes.map((name) => {
        const theme = themes[name as ThemeName];
        const isActive = name === currentTheme;

        return (
          <Pressable
            key={name}
            onPress={() => {
              if (!isActive) onThemeChange(name);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: isActive }}
            {...({ 'aria-pressed': isActive } as const)}
            style={{
              backgroundColor: theme.colors.card,
              borderRadius: 12,
              padding: 16,
              borderWidth: 1.5,
              borderColor: isActive ? colors.primary : colors.border,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              {/* The card previews `theme`, so its ink uses that theme's own
                  text/primary — the current theme's ink fails contrast on the
                  cross-theme card (e.g. modern text on the modern-dark card). */}
              <Body style={{ fontWeight: '700', color: theme.colors.text }}>
                {t(`settings.theme_${name}` as never)}
              </Body>
              {isActive ? (
                <Caption style={{ color: theme.colors.primary, fontWeight: '600' }}>{t('settings.theme_active')}</Caption>
              ) : null}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              {theme.palette.map((tone, index) => (
                <View
                  key={index}
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: 8,
                    backgroundColor: tone,
                    borderWidth: 1.5,
                    borderColor: colors.border,
                  }}
                />
              ))}
              <View style={{ width: 1, height: 16, backgroundColor: colors.border, marginHorizontal: 4, opacity: 0.4 }} />
              <View
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: 8,
                  backgroundColor: theme.colors.actionEdit,
                  borderWidth: 1.5,
                  borderColor: colors.border,
                }}
              />
              <View
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: 8,
                  backgroundColor: theme.colors.actionDelete,
                  borderWidth: 1.5,
                  borderColor: colors.border,
                }}
              />
            </View>
            {isActive ? (
              <View
                style={{
                  height: 8,
                  borderRadius: 999,
                  backgroundColor: theme.colors.accentSoft,
                  borderWidth: 1.5,
                  borderColor: colors.border,
                }}
              >
                <View
                  style={{
                    width: '100%',
                    height: '100%',
                    borderRadius: 999,
                    backgroundColor: theme.colors.primary,
                  }}
                />
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </Stack>
  );
}
