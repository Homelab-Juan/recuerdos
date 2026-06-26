import type { Routine } from '@/domains/workouts/types/workout.types';
import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, EmptyState, IconButton } from '@/shared/ui/components';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { useTheme } from '@/shared/ui/theme';
import { X } from 'lucide-react-native';
import React from 'react';
import { ActivityIndicator, FlatList, Pressable, useWindowDimensions } from 'react-native';

export function DayPlannerModal({
  visible,
  dayKey,
  currentRoutineId,
  loading,
  routines,
  onSelectRoutine,
  onSelectRestDay,
  onClose,
}: {
  visible: boolean;
  dayKey: string;
  currentRoutineId: Id<'fitness_routines'> | null;
  loading: boolean;
  routines: Routine[];
  onSelectRoutine: (routineId: Id<'fitness_routines'>) => Promise<unknown>;
  onSelectRestDay: () => Promise<unknown>;
  onClose: () => void;
}) {
  const { colors, tokens } = useTheme();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const handleSelect = async (routineId: Id<'fitness_routines'>) => {
    await onSelectRoutine(routineId);
    onClose();
  };

  const handleRestDay = async () => {
    await onSelectRestDay();
    onClose();
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode="list"
      title={t('day_planner.title')}
      subtitle={dayKey}
      sheetPosition="bottom"
      maxBodyHeight={480}
      headerRight={
        isTablet ? (
          <Button label={t('common.close')} variant="ghost" fullWidth={false} onPress={onClose} />
        ) : (
          <IconButton icon={<X size={18} color={colors.subtext} />} tone="neutral" onPress={onClose} />
        )
      }
      footerActions={{
        action: {
          label: currentRoutineId === null
            ? t('day_planner.checked_rest_day')
            : t('day_planner.mark_rest_day'),
          onPress: () => void handleRestDay(),
          variant: currentRoutineId === null ? 'secondary' : 'danger',
        },
      }}
    >
      {loading ? (
        <Body>{t('common.loading')}</Body>
      ) : routines.length === 0 ? (
        <EmptyState title={t('day_planner.no_routines')} />
      ) : (
        <FlatList
          data={routines}
          keyExtractor={(item) => item._id}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12 }}
          ListHeaderComponent={
            <Body color="subtext" style={{ paddingTop: 4, paddingBottom: 8 }}>
              {t('day_planner.select_routine')}
            </Body>
          }
          renderItem={({ item }) => {
            const isActive = item._id === currentRoutineId;
            return (
              <Pressable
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
                {isActive ? (
                  <Body color="primary" style={{ fontWeight: '700' }}>
                    OK
                  </Body>
                ) : null}
              </Pressable>
            );
          }}
        />
      )}
    </Sheet>
  );
}

export default DayPlannerModal;
