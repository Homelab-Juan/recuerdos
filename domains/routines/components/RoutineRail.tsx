import type { Routine } from '@/domains/routines/types/routine.types';
import { Body, Chip, IconButton } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { Plus } from 'lucide-react-native';
import type { Id } from '@/lib/convex/queries';
import { ScrollView } from 'react-native';

type RoutineRailProps = {
  routines: Routine[];
  selectedId: Id<'fitness_routines'> | null;
  onSelect: (id: Id<'fitness_routines'>) => void;
  onAdd: () => void;
};

export function RoutineRail({ routines, selectedId, onSelect, onAdd }: RoutineRailProps) {
  const { colors } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 4, gap: 10 }}>
      <IconButton icon={<Plus size={18} color={colors.text} />} onPress={onAdd} />
      {routines.map((routine) => {
        const active = routine._id === selectedId;
        return (
          <Chip
            key={routine._id}
            selected={active}
            onPress={() => onSelect(routine._id)}
            style={{ maxWidth: 160, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999 }}
          >
            <Body style={{ color: colors.text }} numberOfLines={1}>{routine.name}</Body>
          </Chip>
        );
      })}
    </ScrollView>
  );
}
