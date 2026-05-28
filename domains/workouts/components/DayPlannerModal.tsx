import type { Routine } from '@/domains/workouts/types/workout.types';
import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, Caption, EmptyState, IconButton, TitleM } from '@/ui/components';
import { PopupOverlay } from '@/ui/components/PopupOverlay';
import { useTheme } from '@/ui/theme';
import { X } from 'lucide-react-native';
import React from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isTablet = width >= 768;
  const headerHeight = 96;
  const footerHeight = 92;
  const rowHeight = 84;
  const listHeaderHeight = 44;
  const maxAvailableHeight = Math.max(260, height - insets.top - insets.bottom - 24);
  const availableBodyHeight = Math.max(140, maxAvailableHeight - headerHeight - footerHeight);
  const desiredBodyHeight = loading
    ? 120
    : routines.length === 0
      ? 180
      : Math.min(listHeaderHeight + routines.length * rowHeight + 12, availableBodyHeight);
  const sheetHeight = Math.max(220, Math.min(maxAvailableHeight, headerHeight + footerHeight + desiredBodyHeight));

  const handleSelect = async (routineId: Id<'fitness_routines'>) => {
    await onSelectRoutine(routineId);
    onClose();
  };

  const handleRestDay = async () => {
    await onSelectRestDay();
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <PopupOverlay onClose={onClose} preset="bottom-sheet">
        <View
          style={{
            width: '100%',
            height: sheetHeight,
            backgroundColor: colors.card,
            borderTopLeftRadius: tokens.radius.xl,
            borderTopRightRadius: tokens.radius.xl,
            borderWidth: 1.5,
            borderColor: colors.border,
            overflow: 'hidden',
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
              <Caption color="subtext">{dayKey}</Caption>
            </View>
            {isTablet ? (
              <Button label={t('common.close')} variant="ghost" fullWidth={false} onPress={onClose} />
            ) : (
              <IconButton icon={<X size={18} color={colors.subtext} />} tone="neutral" onPress={onClose} />
            )}
          </View>

          <View style={{ height: desiredBodyHeight, minHeight: 0 }}>
            {loading ? (
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 24 }}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : routines.length === 0 ? (
              <View style={{ flex: 1, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 }}>
                <EmptyState title={t('day_planner.no_routines')} />
              </View>
            ) : (
              <FlatList
                data={routines}
                keyExtractor={(item) => item._id}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12 }}
                ListHeaderComponent={
                  <View style={{ paddingTop: 10, paddingHorizontal: 4, paddingBottom: 8 }}>
                    <Caption color="subtext">{t('day_planner.select_routine')}</Caption>
                  </View>
                }
                renderItem={({ item }) => {
                  const isActive = item._id === currentRoutineId;
                  return (
                    <Pressable
                      onPress={() => {
                        void handleSelect(item._id);
                      }}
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
                      <Body color={isActive ? 'primary' : 'text'}>{item.name}</Body>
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
          </View>

          <View
            style={{
              borderTopWidth: 1,
              borderColor: colors.border,
              paddingHorizontal: 16,
              paddingTop: 12,
              paddingBottom: Math.max(12, insets.bottom + 4),
              backgroundColor: colors.card,
            }}
          >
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
