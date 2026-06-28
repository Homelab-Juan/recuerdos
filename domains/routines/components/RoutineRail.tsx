import type { Routine } from '@/domains/routines/types/routine.types';
import { Body, ThemedCard } from '@/shared/ui/components';
import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import { ChevronDown, Plus } from 'lucide-react-native';
import type { Id } from '@/lib/convex/queries';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';

type RoutineRailProps = {
  routines: Routine[];
  selectedId: Id<'fitness_routines'> | null;
  onSelect: (id: Id<'fitness_routines'>) => void;
  onAdd: () => void;
};

export function RoutineRail({ routines, selectedId, onSelect, onAdd }: RoutineRailProps) {
  const { colors } = useTheme();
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
      <Pressable onPress={() => setVisible(true)}>
        <ThemedCard>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Body style={{ color: colors.text, fontWeight: '600' }} numberOfLines={1}>
              {selected ? selected.name : t('day_planner.select_routine')}
            </Body>
            <ChevronDown size={18} color={colors.subtext} />
          </View>
        </ThemedCard>
      </Pressable>

      <Modal
        visible={visible}
        transparent
        animationType="fade"
        onRequestClose={() => setVisible(false)}
      >
        <Pressable style={styles.overlay} onPress={() => setVisible(false)}>
          <Pressable style={[styles.sheet, { backgroundColor: colors.card }]}>
            <Body style={[styles.title, { color: colors.text }]}>{t('day_planner.select_routine')}</Body>
            <ScrollView style={styles.list}>
              {routines.map((routine) => {
                const active = routine._id === selectedId;
                return (
                  <TouchableOpacity
                    key={routine._id}
                    style={[styles.option, { borderBottomColor: colors.border }]}
                    onPress={() => handleSelect(routine._id)}
                  >
                    <Body style={{ color: colors.text, fontWeight: active ? '700' : '400' }}>
                      {routine.name}
                    </Body>
                    {active ? <Body color="primary">{'✓'}</Body> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              style={[styles.addButton, { borderTopColor: colors.border }]}
              onPress={handleAdd}
            >
              <Plus size={18} color={colors.primary} />
              <Body color="primary" style={{ fontWeight: '600' }}>{t('routines.new_routine')}</Body>
            </TouchableOpacity>
            <TouchableOpacity style={styles.cancelButton} onPress={() => setVisible(false)}>
              <Body color="subtext">{t('common.cancel')}</Body>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingTop: 20,
    paddingBottom: 32,
    maxHeight: '60%',
  },
  title: {
    fontWeight: '700',
    fontSize: 17,
    textAlign: 'left',
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  list: {
    maxHeight: 300,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  cancelButton: {
    alignItems: 'center',
    paddingVertical: 14,
    marginTop: 4,
  },
});
