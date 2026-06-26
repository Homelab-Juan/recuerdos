import { t } from '@/i18n';
import { Body, Section, ThemedCard, ThemedFrame } from '@/shared/ui/components';
import { Screen, Stack } from '@/shared/ui/layout';
import { useRouter } from 'expo-router';
import { Building2, ChevronRight, FolderTree, Store } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import type { ThemeColors } from '@/shared/ui/theme';
import { useTheme } from '@/shared/ui/theme';

type ConfigItem = {
  id: string;
  label: string;
  description: string;
  href: '/finance/cuentas' | '/finance/categorias' | '/finance/tiendas';
  Icon: typeof Building2;
};

const CONFIG_ITEMS: ConfigItem[] = [
  {
    id: 'cuentas',
    label: t('configuration.cuentas'),
    description: t('configuration.cuentas_description'),
    href: '/finance/cuentas',
    Icon: Building2,
  },
  {
    id: 'categorias',
    label: t('configuration.categorias'),
    description: t('configuration.categorias_description'),
    href: '/finance/categorias',
    Icon: FolderTree,
  },
  {
    id: 'tiendas',
    label: t('configuration.tiendas'),
    description: t('configuration.tiendas_description'),
    href: '/finance/tiendas',
    Icon: Store,
  },
];

function ConfigRow({ item, colors }: { item: ConfigItem; colors: ThemeColors }) {
  const router = useRouter();
  const { Icon } = item;

  return (
    <Pressable
      onPress={() => router.navigate(item.href)}
      accessibilityRole="button"
      accessibilityLabel={item.label}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <ThemedCard>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.primarySoft ?? colors.card,
            }}
          >
            <Icon size={20} color={colors.primary} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Body style={{ fontWeight: '700' }}>{item.label}</Body>
            <Body color="subtext" style={{ fontSize: 12 }}>{item.description}</Body>
          </View>
          <ChevronRight size={18} color={colors.subtext} />
        </View>
      </ThemedCard>
    </Pressable>
  );
}

export function ConfiguracionScreen() {
  const { colors } = useTheme();

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <ThemedFrame>
        <Stack space={16}>
          <Section title={t('configuration.title')}>
            <View style={{ gap: 10 }}>
              {CONFIG_ITEMS.map((item) => (
                <ConfigRow key={item.id} item={item} colors={colors} />
              ))}
            </View>
          </Section>
        </Stack>
      </ThemedFrame>
    </Screen>
  );
}
