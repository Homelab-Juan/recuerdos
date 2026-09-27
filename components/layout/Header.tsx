import { useViewer } from '@/lib/auth';
import { RouteTitle } from '@/shared/ui/components/RouteTitle';
import { useTheme } from '@/shared/ui/theme';
import { themes } from '@/shared/ui/theme/themes';
import { V } from '@/shared/ui/theme/victorianTokens';
import { useRouter } from 'expo-router';
import { Sparkles } from 'lucide-react-native';
import { Image, Text, TouchableOpacity, View } from 'react-native';
import { t } from '@/i18n';

function HeaderUserButton() {
  const router = useRouter();
  const viewer = useViewer();
  const { colors } = useTheme();

  return (
    <TouchableOpacity
      className="px-2 py-1"
      onPress={() => router.push('/settings/user')}
      accessibilityRole="button"
      accessibilityLabel={t('accessibility.open_profile')}
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 16,
          overflow: 'hidden',
          borderWidth: 1.5,
          borderColor: colors.border,
          backgroundColor: colors.card,
        }}
      >
        {viewer?.image ? (
          <Image source={{ uri: viewer.image }} style={{ width: 32, height: 32 }} resizeMode="cover" />
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

function HeaderSocialButton() {
  const router = useRouter();
  const { colors, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';

  return (
    <TouchableOpacity
      className="px-2 py-1"
      onPress={() => router.push('/social')}
      accessibilityRole="button"
      accessibilityLabel={t('accessibility.open_social')}
    >
      <View
        style={{
          minWidth: 32,
          height: 32,
          borderRadius: 16,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: isModern ? 1 : 2,
          borderColor: colors.border,
          backgroundColor: colors.card,
        }}
      >
        <Text style={{ color: colors.text, fontSize: 14, lineHeight: 18 }}>👥</Text>
      </View>
    </TouchableOpacity>
  );
}

function HeaderAskButton() {
  const router = useRouter();
  const { colors, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';

  return (
    <TouchableOpacity
      className="px-2 py-1"
      onPress={() => router.push('/ai')}
      accessibilityRole="button"
      accessibilityLabel={t('accessibility.open_ai')}
      testID="header-ask-button"
    >
      <View
        style={{
          minWidth: 32,
          height: 32,
          borderRadius: 16,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: isModern ? 1 : 2,
          borderColor: colors.border,
          backgroundColor: colors.card,
        }}
      >
        <Sparkles size={16} color={colors.text} />
      </View>
    </TouchableOpacity>
  );
}

export function HeaderRightActions() {
  return (
    <View role="banner" style={{ flexDirection: 'row', alignItems: 'center' }}>
      <RouteTitle />
      <HeaderAskButton />
      <HeaderSocialButton />
      <HeaderUserButton />
    </View>
  );
}

export function HeaderMenuButton({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();

  return (
    <TouchableOpacity
      className="px-3 py-2"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t('accessibility.open_sidebar')}
    >
      <View style={{ gap: 4 }}>
        <View style={{ width: 18, height: 2, borderRadius: 1, backgroundColor: colors.text }} />
        <View style={{ width: 18, height: 2, borderRadius: 1, backgroundColor: colors.text }} />
        <View style={{ width: 18, height: 2, borderRadius: 1, backgroundColor: colors.text }} />
      </View>
    </TouchableOpacity>
  );
}

export function HeaderHomeTitle() {
  const router = useRouter();
  const { themeName } = useTheme();
  const isModern = themeName !== 'cupcake';
  const titleColor = isModern ? (themes[themeName].colors.onSurface ?? themes[themeName].colors.text) : V.text;

  return (
    <TouchableOpacity
      onPress={() => router.navigate('/')}
      accessibilityRole="button"
      accessibilityLabel={t('accessibility.go_home')}
      className="px-2 py-1"
    >
      <Text style={{ color: titleColor, fontSize: 16, fontWeight: '700', letterSpacing: 0.3 }}>
        {t('app.name')}
      </Text>
    </TouchableOpacity>
  );
}
