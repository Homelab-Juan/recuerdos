import type { Routine } from '@/domains/routines/types/routine.types';
import { Body, ThemedCard } from '@/shared/ui/components';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import { ChevronDown } from 'lucide-react-native';
import type { Id } from '@/lib/convex/queries';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

type RoutineRailProps = {
  routines: Routine[];
  selectedId: Id<'fitness_routines'> | null;
  onSelect: (id: Id<'fitness_routines'>) => void;
  onAdd: () => void;
  children?: React.ReactNode;
};

export function RoutineRail({ routines, selectedId, onSelect, onAdd, children }: RoutineRailProps) {
  const { colors, tokens } = useTheme();
  const [visible, setVisible] = useState(false);
  const selected = routines.find((r) => r._id === selectedId);

  const handleSelect = (id: Id<'fitness_routines'>) => {
    setVisible(false);
    onSelect(id);
  };

  const handleAdd = () => {
    setVisible(false);
    onAdd();
  };

  return (
    <>
      <ThemedCard>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <Pressable onPress={() => setVisible(true)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 8 }}>
            <Body style={{ color: colors.text, fontWeight: '700', fontSize: 17, flex: 1, flexShrink: 1 }}>
              {selected ? selected.name : t('day_planner.select_routine')}
            </Body>
            <ChevronDown size={18} color={colors.subtext} />
          </Pressable>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            {children}
          </View>
        </View>
      </ThemedCard>

      <Sheet
        visible={visible}
        onClose={() => setVisible(false)}
        mode="list"
        title={t('day_planner.select_routine')}
        subtitle={t('common.select_hint')}
        sheetPosition="bottom"
        footerActions={{
          action: {
            label: t('routines.new_routine'),
            onPress: handleAdd,
            variant: 'secondary',
          },
        }}
      >
        {routines.map((item) => {
          const isActive = item._id === selectedId;
          return (
            <Pressable
              key={item._id}
              onPress={() => void handleSelect(item._id)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderRadius: tokens.radius.lg,
                borderWidth: 1.5,
                borderColor: isActive ? colors.primary : colors.border,
                backgroundColor: isActive ? colors.primarySoft : colors.card,
                paddingHorizontal: 14,
                paddingVertical: 13,
                marginBottom: 8,
              }}
            >
              <Body style={{ color: isActive ? colors.primary : colors.text, fontWeight: isActive ? '700' : '500' }}>
                {item.name}
              </Body>
            </Pressable>
          );
        })}
      </Sheet>
    </>
  );
}
