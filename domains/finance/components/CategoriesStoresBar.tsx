import { t } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { FolderTree, Store } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

export function CategoriesStoresBar() {
  const { colors, tokens } = useTheme();
  const router = useRouter();
  return (
    <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10, paddingHorizontal: 4 }}>
      <Pressable
        onPress={() => router.navigate('/finance/categories')}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingVertical: 8,
          paddingHorizontal: 12,
          borderRadius: tokens.radius.md,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: pressed ? colors.card : colors.inputBg,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <FolderTree size={20} color={colors.text} />
        <Body color="text" style={{ fontSize: 15, fontWeight: '600' }}>{t('configuration.categorias')}</Body>
      </Pressable>
      <Pressable
        onPress={() => router.navigate('/finance/stores')}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingVertical: 8,
          paddingHorizontal: 12,
          borderRadius: tokens.radius.md,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: pressed ? colors.card : colors.inputBg,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Store size={20} color={colors.text} />
        <Body color="text" style={{ fontSize: 15, fontWeight: '600' }}>{t('configuration.tiendas')}</Body>
      </Pressable>
    </View>
  );
}
