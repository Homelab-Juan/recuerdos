import type { Routine } from '@/domains/routines/types/routine.types';
import { Body, ThemedCard } from '@/shared/ui/components';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import { ChevronDown } from 'lucide-react-native';
import type { RoutineId } from '@/lib/types/branded';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

type RoutineRailProps = {
  routines: Routine[];
  selectedId: RoutineId | null;
  onSelect: (id: RoutineId) => void;
  onAdd: () => void;
  children?: React.ReactNode;
};

export function RoutineRail({ routines, selectedId, onSelect, onAdd, children }: RoutineRailProps) {
  // useTheme remainder: lucide icon `color` props take strings, not vars.
  const { colors, tokens } = useTheme();
  const [visible, setVisible] = useState(false);
  const selected = routines.find((r) => r.id === selectedId);

  const handleSelect = (id: RoutineId) => {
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
            <Body className="text-text font-bold" style={{ fontSize: 17, flex: 1, flexShrink: 1 }}>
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
          const isActive = item.id === selectedId;
          return (
            <Pressable
              key={item.id}
              onPress={() => void handleSelect(item.id)}
              className={isActive ? 'border-primary bg-primary-soft' : 'border-border bg-card'}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderRadius: tokens.radius.lg,
                borderWidth: 1.5,
                paddingHorizontal: 14,
                paddingVertical: 13,
                marginBottom: 8,
              }}
            >
              <Body className={isActive ? 'text-primary font-bold' : 'text-text font-medium'}>
                {item.name}
              </Body>
            </Pressable>
          );
        })}
      </Sheet>
    </>
  );
}
