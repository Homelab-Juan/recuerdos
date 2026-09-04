import { t } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { FolderTree, Store } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

export function CategoriesStoresBar() {
  const { colors, tokens } = useTheme();
  const router = useRouter();
  return (
    <View style={styles.container}>
      <Pressable
        onPress={() => router.navigate('/finance/categories')}
        style={({ pressed }) => [
          styles.button,
          {
            borderRadius: tokens.radius.md,
            borderColor: colors.border,
            backgroundColor: pressed ? colors.card : (colors.cardAlt ?? colors.card),
            opacity: pressed ? 0.75 : 1,
          },
        ]}
        accessibilityRole="button"
        accessibilityLabel={t('configuration.categorias')}
      >
        <View style={[styles.iconBox, { backgroundColor: colors.primary + '18' }]}>
          <FolderTree size={18} color={colors.primary} />
        </View>
        <Body color="text" style={styles.label}>{t('configuration.categorias')}</Body>
      </Pressable>
      <Pressable
        onPress={() => router.navigate('/finance/stores')}
        style={({ pressed }) => [
          styles.button,
          {
            borderRadius: tokens.radius.md,
            borderColor: colors.border,
            backgroundColor: pressed ? colors.card : (colors.cardAlt ?? colors.card),
            opacity: pressed ? 0.75 : 1,
          },
        ]}
        accessibilityRole="button"
        accessibilityLabel={t('configuration.tiendas')}
      >
        <View style={[styles.iconBox, { backgroundColor: colors.primary + '18' }]}>
          <Store size={18} color={colors.primary} />
        </View>
        <Body color="text" style={styles.label}>{t('configuration.tiendas')}</Body>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  button: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
  iconBox: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
  },
});

