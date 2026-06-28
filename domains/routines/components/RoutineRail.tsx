import type { Routine } from '@/domains/routines/types/routine.types';
import { Body, ThemedCard } from '@/shared/ui/components';
import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import { ChevronDown } from 'lucide-react-native';
import type { Id } from '@/lib/convex/queries';
import { Alert, Pressable, View } from 'react-native';

type RoutineRailProps = {
  routines: Routine[];
  selectedId: Id<'fitness_routines'> | null;
  onSelect: (id: Id<'fitness_routines'>) => void;
  onAdd: () => void;
};

export function RoutineRail({ routines, selectedId, onSelect, onAdd }: RoutineRailProps) {
  const { colors } = useTheme();
  const selected = routines.find((r) => r._id === selectedId);

  const openPicker = () => {
    const options = routines.map((r) => ({
      text: r.name,
      onPress: () => onSelect(r._id),
    }));
    Alert.alert(t('routines.select_routine'), '', [
      ...options,
      { text: t('routines.new_routine'), onPress: onAdd },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  return (
    <Pressable onPress={openPicker}>
      <ThemedCard>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Body style={{ color: colors.text, fontWeight: '600' }} numberOfLines={1}>
            {selected ? selected.name : t('routines.select_routine')}
          </Body>
          <ChevronDown size={18} color={colors.subtext} />
        </View>
      </ThemedCard>
    </Pressable>
  );
}
