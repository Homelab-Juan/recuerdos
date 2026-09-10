import type { Exercise, Log } from '@/domains/workouts/types/workout.types';
import { useFontScale } from '@/shared/hooks';
import { t } from '@/i18n';
import type { ExerciseId } from '@/lib/types/branded';
import { Body, Caption, Card, Divider, Input, TitleM } from '@/shared/ui/components';
import { Stack } from '@/shared/ui/layout';
import React, { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SetRow } from './SetRow';

type ExerciseCardProps = {
  exercise: Exercise;
  logs: Log[];
  dayKey: string;
  onLog: (exerciseId: ExerciseId, setNumber: number, reps: number, weight: number, side?: 'left' | 'right') => Promise<unknown>;
  todayNote?: string;
  previousNote?: string;
  onSaveNote: (notes: string) => Promise<unknown>;
  previousLogs?: Log[];
};

export const ExerciseCard = React.memo(function ExerciseCard({
  exercise,
  logs,
  dayKey,
  onLog,
  todayNote,
  previousNote,
  onSaveNote,
  previousLogs,
}: ExerciseCardProps) {
  const [open, setOpen] = useState(true);
  const [noteText, setNoteText] = useState(todayNote ?? '');
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteSaveError, setNoteSaveError] = useState(false);
  const openProgress = useSharedValue(1);

  useEffect(() => {
    setNoteText(todayNote ?? '');
  }, [todayNote]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    openProgress.value = withTiming(next ? 1 : 0, { duration: 240 });
  };

  const fontScale = useFontScale();
  const rowCount = exercise.trackSides ? exercise.sets * 2 : exercise.sets;
  const expandedHeight = (rowCount * 76 + 180) * fontScale;
  const bodyStyle = useAnimatedStyle(() => ({
    opacity: openProgress.value,
    maxHeight: openProgress.value * expandedHeight,
    overflow: 'hidden',
  }));

  return (
    <Card>
      <Pressable
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={`${open ? t('common.collapse') : t('common.expand')}: ${exercise.name}`}
      >
        <View className="flex-row items-center gap-3">
          <View className="flex-1 gap-1">
            <TitleM>{exercise.name}</TitleM>
            <Caption color="subtext">
              {exercise.sets} x {exercise.reps}
            </Caption>
          </View>
          <Caption color="subtext">{open ? '▲' : '▼'}</Caption>
        </View>
      </Pressable>

      <Animated.View style={bodyStyle}>
        <Stack space={8}>
          <Divider />
          <View className="flex-row items-center gap-2 px-1" style={{ marginBottom: -6, marginTop: 4 }}>
            <View style={{ width: 34 }} />
            {exercise.trackSides ? <View style={{ width: 34 }} /> : null}
            <View className="flex-1">
              <Caption color="subtext" style={{ fontWeight: '600', textAlign: 'center' }}>
                Reps
              </Caption>
            </View>
            <View className="flex-1">
              <Caption color="subtext" style={{ fontWeight: '600', textAlign: 'center' }}>
                Peso
              </Caption>
            </View>
            <View style={{ width: 24 }} />
          </View>

          {Array.from({ length: exercise.sets }, (_, index) => {
            if (exercise.trackSides) {
              const leftLog = logs.find(
                (log) => log.exerciseId === exercise.id && log.setNumber === index + 1 && log.side === 'left',
              );
              const rightLog = logs.find(
                (log) => log.exerciseId === exercise.id && log.setNumber === index + 1 && log.side === 'right',
              );
              const previousLeft = previousLogs?.find(
                (log) => log.exerciseId === exercise.id && log.setNumber === index + 1 && log.side === 'left',
              );
              const previousRight = previousLogs?.find(
                (log) => log.exerciseId === exercise.id && log.setNumber === index + 1 && log.side === 'right',
              );
              return (
                <View key={`${dayKey}-${index}`} className="flex-row items-stretch gap-2">
                  <View style={{ width: 34, alignItems: 'center', justifyContent: 'center' }}>
                    <Body style={{ fontWeight: '700' }}>{index + 1}</Body>
                  </View>
                  <View className="flex-1 gap-0">
                    <SetRow
                      setNumber={null}
                      showSetNumber={false}
                      sideLabel={t('workouts.left_short')}
                      initialReps={leftLog ? String(leftLog.reps) : ''}
                      initialWeight={leftLog ? String(leftLog.weight) : ''}
                      prevReps={previousLeft ? String(previousLeft.reps) : undefined}
                      prevWeight={previousLeft ? String(previousLeft.weight) : undefined}
                      onLog={(reps, weight) => onLog(exercise.id, index + 1, reps, weight, 'left')}
                    />
                    <SetRow
                      setNumber={null}
                      showSetNumber={false}
                      sideLabel={t('workouts.right_short')}
                      initialReps={rightLog ? String(rightLog.reps) : ''}
                      initialWeight={rightLog ? String(rightLog.weight) : ''}
                      prevReps={previousRight ? String(previousRight.reps) : undefined}
                      prevWeight={previousRight ? String(previousRight.weight) : undefined}
                      onLog={(reps, weight) => onLog(exercise.id, index + 1, reps, weight, 'right')}
                    />
                  </View>
                </View>
              );
            }

            const log = logs.find(
              (entry) => entry.exerciseId === exercise.id && entry.setNumber === index + 1 && !entry.side,
            );
            const previousLog = previousLogs?.find(
              (entry) => entry.exerciseId === exercise.id && entry.setNumber === index + 1 && !entry.side,
            );
            return (
              <SetRow
                key={`${dayKey}-${index}`}
                setNumber={index + 1}
                initialReps={log ? String(log.reps) : ''}
                initialWeight={log ? String(log.weight) : ''}
                prevReps={previousLog ? String(previousLog.reps) : undefined}
                prevWeight={previousLog ? String(previousLog.weight) : undefined}
                onLog={(reps, weight) => onLog(exercise.id, index + 1, reps, weight)}
              />
            );
          })}

          {exercise.notes ? <Body color="subtext">{exercise.notes}</Body> : null}
          {previousNote ? (
            <Caption color="subtext">
              {t('workouts.last_time')} {previousNote}
            </Caption>
          ) : null}
          <Input
            value={noteText}
            onChangeText={(value) => {
              setNoteText(value);
              setNoteSaveError(false);
            }}
            onBlur={async () => {
              setNoteSaving(true);
              setNoteSaveError(false);
              try {
                await onSaveNote(noteText);
              } catch {
                setNoteSaveError(true);
              } finally {
                setNoteSaving(false);
              }
            }}
            placeholder={t('workouts.notes_today_placeholder')}
            multiline
            numberOfLines={3}
            style={{ minHeight: 72, textAlignVertical: 'top', paddingTop: 8 }}
          />
          {noteSaving ? <Caption color="subtext">{t('workouts.saving')}</Caption> : null}
          {noteSaveError ? <Caption color="danger">{t('workouts.save_error')}</Caption> : null}
        </Stack>
      </Animated.View>
    </Card>
  );
});
