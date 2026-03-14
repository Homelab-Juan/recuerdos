import type { Routine } from '@/features/workouts/types/workout.types';
import type { Id } from '@/lib/convex/queries';
import { t } from '@/src/i18n';
import { Body, Button, Caption, EmptyState, IconButton, TitleM } from '@/ui/components';
import { PopupOverlay } from '@/ui/components/PopupOverlay';
import { useTheme } from '@/ui/theme';
import { formatDayKeyLong } from '@/utils/dateUtils';
import { X } from 'lucide-react-native';
import React from 'react';
import {
    ActivityIndicator,
    Modal,
    Pressable,
    ScrollView,
    useWindowDimensions,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// ─── DayPlannerModal ──────────────────────────────────────────────────────────
//
// A focused routine-picker for a specific calendar day.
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
  currentRoutineId: Id<'routines'> | null;
  loading: boolean;
  routines: Routine[];
  onSelectRoutine: (routineId: Id<'routines'>) => Promise<unknown>;
  onSelectRestDay: () => Promise<unknown>;
  onClose: () => void;
}) {
  const { colors, tokens } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const handleSelect = async (routineId: Id<'routines'>) => {
    await onSelectRoutine(routineId);
    onClose();
  };

  const handleRestDay = async () => {
    await onSelectRestDay();
    onClose();
  };

  const displayDate = formatDayKeyLong(dayKey);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <PopupOverlay onClose={onClose} preset="bottom-sheet">
        <View
          style={{
            backgroundColor: colors.card,
            borderTopLeftRadius: tokens.radius.xl,
            borderTopRightRadius: tokens.radius.xl,
            borderWidth: 1,
            borderColor: colors.border,
            maxHeight: '82%',
            paddingBottom: Math.max(14, insets.bottom + 6),
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              paddingHorizontal: 20,
              paddingTop: 18,
              paddingBottom: 12,
              borderBottomWidth: 1,
              borderColor: colors.border,
            }}
          >
            <View style={{ flex: 1, paddingRight: 8 }}>
              <TitleM>{t('day_planner.title')}</TitleM>
              <Caption color="subtext" numberOfLines={1}>{displayDate}</Caption>
            </View>
            {isTablet ? (
              <Button label={t('common.close')} variant="ghost" fullWidth={false} onPress={onClose} />
            ) : (
              <IconButton icon={<X size={18} color={colors.subtext} />} tone="neutral" onPress={onClose} />
            )}
          </View>

          {loading && (
            <View style={{ paddingVertical: 22, alignItems: 'center' }}>
              <ActivityIndicator color={colors.primary} />
            </View>
          )}

          {!loading && routines.length === 0 && (
            <View style={{ paddingHorizontal: 20, paddingTop: 12 }}>
              <EmptyState title={t('day_planner.no_routines')} />
            </View>
          )}

          {!loading && routines.length > 0 ? (
            <View style={{ paddingTop: 10, paddingHorizontal: 16 }}>
              <Caption color="subtext">{t('day_planner.select_routine')}</Caption>
            </View>
          ) : null}

          <ScrollView
            style={{ maxHeight: 420, minHeight: routines.length > 0 ? 136 : undefined }}
            contentContainerStyle={{ paddingTop: 8, paddingHorizontal: 12, paddingBottom: 8, gap: 8 }}
            showsVerticalScrollIndicator={false}
          >
            {routines.map((r) => {
              const isActive = r._id === currentRoutineId;
              return (
                <Pressable
                  key={r._id}
                  onPress={() => handleSelect(r._id)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderRadius: tokens.radius.lg,
                    borderWidth: 1,
                    borderColor: isActive ? colors.primary : colors.border,
                    backgroundColor: isActive ? colors.primarySoft : colors.card,
                    paddingHorizontal: 14,
                    paddingVertical: 13,
                  }}
                >
                  <Body color={isActive ? 'primary' : 'text'}>{r.name}</Body>
                  {isActive ? <Body color="primary" style={{ fontWeight: '700' }}>OK</Body> : null}
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={{ paddingHorizontal: 16, paddingTop: 14 }}>
            <Button
              label={currentRoutineId === null ? t('day_planner.checked_rest_day') : t('day_planner.mark_rest_day')}
              variant={currentRoutineId === null ? 'secondary' : 'danger'}
              onPress={() => {
                void handleRestDay();
              }}
            />
          </View>
        </View>
      </PopupOverlay>
    </Modal>
  );
}

export default DayPlannerModal;
