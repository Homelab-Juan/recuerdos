import { DayPlannerModal } from '@/components/ui/DayPlannerModal';
import { useKeyboardAction } from '@/components/ui/KeyboardToolbar';
import { TODAY_KEY, useWorkoutDay } from '@/features/workouts/hooks/useWorkoutDay';
import type { Exercise, Log } from '@/features/workouts/types/workout.types';
import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/src/hooks/useCachedQuery';
import { t } from '@/src/i18n';
import { Badge, Body, Button, Caption, Card, Divider, EmptyState, Input, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { V } from '@/ui/theme/victorianTokens';
import { DayOrnament, OrnateCard, OrnateFrame } from '@/ui/victorian';
import { getWeekDays, toDayKey } from '@/utils/dateUtils';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

const DAYS_SHORT = [
  t('workouts.days_short.mon'),
  t('workouts.days_short.tue'),
  t('workouts.days_short.wed'),
  t('workouts.days_short.thu'),
  t('workouts.days_short.fri'),
  t('workouts.days_short.sat'),
  t('workouts.days_short.sun'),
];

function parseLocalizedDecimal(value: string): number {
  return Number.parseFloat(value.trim().replace(/,/g, '.'));
}

function WeekNav({ weekOffset, days, selectedKey, assignedDayKeys, stepsReachedByDayKey, workoutDoneByDayKey, onPrev, onNext, onSelectDay, onDateRangePress }: { weekOffset: number; days: Date[]; selectedKey: string; assignedDayKeys: string[]; stepsReachedByDayKey: Record<string, boolean>; workoutDoneByDayKey: Record<string, boolean>; onPrev: () => void; onNext: () => void; onSelectDay: (key: string) => void; onDateRangePress?: () => void }) {
  const { colors } = useTheme();
  const assigned = new Set(assignedDayKeys);
  const monday = days[0];
  const sunday = days[6];
  const formatRange = (date: Date) => date.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });

  return (
    <OrnateFrame>
      <Stack space={4}>
        <View className="flex-row items-center justify-between">
          <Button label="‹" variant="ghost" fullWidth={false} onPress={onPrev} />
          <Pressable onPress={onDateRangePress}>
            <Body>{formatRange(monday)} - {formatRange(sunday)}</Body>
          </Pressable>
          <Button label="›" variant="ghost" fullWidth={false} onPress={onNext} disabled={weekOffset >= 0} />
        </View>
        <View className="flex-row gap-2">
          {DAYS_SHORT.map((label, index) => {
            const key = toDayKey(days[index]);
            const isSelected = key === selectedKey;
            const isToday = key === TODAY_KEY;
            const hasRoutine = assigned.has(key);
            const stepsReached = Boolean(stepsReachedByDayKey[key]);
            const workoutDone = Boolean(workoutDoneByDayKey[key]);
            return (
              <Pressable
                key={key}
                onPress={() => onSelectDay(key)}
                style={{
                  flex: 1,
                  borderWidth: 2,
                  borderColor: isSelected ? V.goldDark : V.goldDark,
                  backgroundColor: isSelected ? V.creamDark : V.creamLight,
                  borderRadius: 8,
                  paddingVertical: 8,
                  paddingHorizontal: 2,
                  alignItems: 'center',
                  position: 'relative',
                  overflow: 'hidden',
                }}
              >
                <View pointerEvents="none" style={{ position: 'absolute', top: 2, left: 2, right: 2, bottom: 2, borderWidth: 1, borderColor: V.gold, borderRadius: 6 }} />
                <View pointerEvents="none" style={{ position: 'absolute', top: 4, left: 4, right: 4, bottom: 4, borderWidth: 1, borderColor: V.creamDark, borderRadius: 5 }} />
                <Caption style={{ color: V.text }}>{label}</Caption>
                <Body style={{ fontWeight: '700', color: V.text }}>{days[index].getDate()}</Body>
                <View
                  style={{
                    marginTop: 2,
                    width: 8,
                    height: 8,
                    borderRadius: 999,
                    backgroundColor: hasRoutine
                      ? (isSelected ? colors.primary : isToday ? colors.success : colors.primary)
                      : 'transparent',
                    borderWidth: hasRoutine && !isSelected ? 1.5 : 0,
                    borderColor: colors.card,
                    opacity: hasRoutine ? 1 : 0,
                  }}
                />
                <View style={{ position: 'absolute', bottom: 4, alignSelf: 'center' }}>
                  <DayOrnament stepsReached={stepsReached} workoutDone={workoutDone} />
                </View>
              </Pressable>
            );
          })}
        </View>
      </Stack>
    </OrnateFrame>
  );
}

function SetRow({ setNumber, showSetNumber = true, initialReps, initialWeight, onLog, sideLabel, prevReps, prevWeight }: { setNumber: number | null; showSetNumber?: boolean; initialReps: string; initialWeight: string; onLog: (reps: number, weight: number) => Promise<unknown>; sideLabel?: string; prevReps?: string; prevWeight?: string }) {
  const { colors } = useTheme();
  const [reps, setReps] = useState(initialReps);
  const [weight, setWeight] = useState(initialWeight);
  const [saving, setSaving] = useState(false);
  const repsFocused = useRef(false);
  const weightFocused = useRef(false);
  const savedOpacity = useSharedValue(0);
  const errorOpacity = useSharedValue(0);

  useEffect(() => {
    if (!repsFocused.current) setReps(initialReps);
  }, [initialReps]);

  useEffect(() => {
    if (!weightFocused.current) setWeight(initialWeight);
  }, [initialWeight]);

  const flashSaved = () => {
    savedOpacity.value = withTiming(1, { duration: 80 }, () => {
      savedOpacity.value = withTiming(0, { duration: 700 });
    });
  };

  const flashError = () => {
    errorOpacity.value = withTiming(1, { duration: 80 }, () => {
      errorOpacity.value = withTiming(0, { duration: 1500 });
    });
  };

  const commit = async () => {
    const repsValue = parseInt(reps);
    const weightValue = parseLocalizedDecimal(weight);
    if (!isNaN(repsValue) && !isNaN(weightValue)) {
      setSaving(true);
      try {
        await onLog(repsValue, weightValue);
        flashSaved();
      } catch {
        flashError();
      } finally {
        setSaving(false);
      }
    }
  };

  const savedStyle = useAnimatedStyle(() => ({ opacity: savedOpacity.value }));
  const errorStyle = useAnimatedStyle(() => ({ opacity: errorOpacity.value }));

  return (
    <View className="flex-row items-center gap-2 py-2">
      {showSetNumber ? (
        <View style={{ width: 34, alignItems: 'center', justifyContent: 'center' }}>
          <Body style={{ fontWeight: '700', fontSize: 18 }}>{setNumber !== null ? String(setNumber) : ''}</Body>
        </View>
      ) : null}
      {sideLabel ? (
        <View style={{ width: 54, alignItems: 'flex-start', justifyContent: 'center' }}>
          <Badge label={sideLabel} tone="primary" />
        </View>
      ) : null}
      <View className="flex-1">
        <Input value={reps} onChangeText={setReps} onFocus={() => { repsFocused.current = true; }} onBlur={() => { repsFocused.current = false; void commit(); }} keyboardType="number-pad" placeholder={prevReps ?? '—'} style={{ fontSize: 16, textAlign: 'center' }} />
      </View>
      <View className="flex-1">
        <Input value={weight} onChangeText={setWeight} onFocus={() => { weightFocused.current = true; }} onBlur={() => { weightFocused.current = false; void commit(); }} keyboardType="decimal-pad" placeholder={prevWeight ?? '—'} style={{ fontSize: 16, textAlign: 'center' }} />
      </View>
      <View style={{ width: 24, alignItems: 'center' }}>
        {saving ? <ActivityIndicator size="small" color={colors.subtext} /> : (
          <>
            <Animated.Text style={[{ position: 'absolute', color: colors.success, fontWeight: '700' }, savedStyle]}>✓</Animated.Text>
            <Animated.Text style={[{ position: 'absolute', color: colors.danger, fontWeight: '700' }, errorStyle]}>✗</Animated.Text>
          </>
        )}
      </View>
    </View>
  );
}

const ExerciseCard = React.memo(function ExerciseCard({ exercise, logs, dayKey, onLog, todayNote, previousNote, onSaveNote, previousLogs }: { exercise: Exercise; logs: Log[]; dayKey: string; onLog: (exerciseId: Id<'exercises'>, setNumber: number, reps: number, weight: number, side?: 'left' | 'right') => Promise<unknown>; todayNote?: string; previousNote?: string; onSaveNote: (notes: string) => Promise<unknown>; previousLogs?: Log[] }) {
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

  const rowCount = exercise.trackSides ? exercise.sets * 2 : exercise.sets;
  const expandedHeight = rowCount * 76 + 180;
  const bodyStyle = useAnimatedStyle(() => ({ opacity: openProgress.value, maxHeight: openProgress.value * expandedHeight, overflow: 'hidden' }));

  return (
    <Card>
      <Pressable onPress={toggle}>
        <View className="flex-row items-center gap-3">
          <View className="flex-1 gap-1">
            <TitleM>{exercise.name}</TitleM>
            <Caption color="subtext">{exercise.sets} × {exercise.reps}</Caption>
          </View>
          {exercise.trackSides ? <Badge label={t('routines.sides_badge')} tone="primary" /> : null}
          <Caption color="subtext">{open ? '▲' : '▼'}</Caption>
        </View>
      </Pressable>

      <Animated.View style={bodyStyle}>
        <Stack space={8}>
          <Divider />
          <View className="flex-row items-center gap-2 px-1" style={{ marginBottom: -6, marginTop: 4 }}>
            <View style={{ width: 34 }} />
            {exercise.trackSides ? <View style={{ width: 54 }} /> : null}
            <View className="flex-1">
              <Caption color="subtext" style={{ fontWeight: '600', textAlign: 'center' }}>Reps</Caption>
            </View>
            <View className="flex-1">
              <Caption color="subtext" style={{ fontWeight: '600', textAlign: 'center' }}>Peso</Caption>
            </View>
            <View style={{ width: 24 }} />
          </View>
          {Array.from({ length: exercise.sets }, (_, index) => {
            if (exercise.trackSides) {
              const leftLog = logs.find((log) => log.exerciseId === exercise._id && log.setNumber === index + 1 && log.side === 'left');
              const rightLog = logs.find((log) => log.exerciseId === exercise._id && log.setNumber === index + 1 && log.side === 'right');
              const previousLeft = previousLogs?.find((log) => log.exerciseId === exercise._id && log.setNumber === index + 1 && log.side === 'left');
              const previousRight = previousLogs?.find((log) => log.exerciseId === exercise._id && log.setNumber === index + 1 && log.side === 'right');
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
                      onLog={(reps, weight) => onLog(exercise._id, index + 1, reps, weight, 'left')}
                    />
                    <SetRow
                      setNumber={null}
                      showSetNumber={false}
                      sideLabel={t('workouts.right_short')}
                      initialReps={rightLog ? String(rightLog.reps) : ''}
                      initialWeight={rightLog ? String(rightLog.weight) : ''}
                      prevReps={previousRight ? String(previousRight.reps) : undefined}
                      prevWeight={previousRight ? String(previousRight.weight) : undefined}
                      onLog={(reps, weight) => onLog(exercise._id, index + 1, reps, weight, 'right')}
                    />
                  </View>
                </View>
              );
            }

            const log = logs.find((entry) => entry.exerciseId === exercise._id && entry.setNumber === index + 1 && !entry.side);
            const previousLog = previousLogs?.find((entry) => entry.exerciseId === exercise._id && entry.setNumber === index + 1 && !entry.side);
            return (
              <SetRow
                key={`${dayKey}-${index}`}
                setNumber={index + 1}
                initialReps={log ? String(log.reps) : ''}
                initialWeight={log ? String(log.weight) : ''}
                prevReps={previousLog ? String(previousLog.reps) : undefined}
                prevWeight={previousLog ? String(previousLog.weight) : undefined}
                onLog={(reps, weight) => onLog(exercise._id, index + 1, reps, weight)}
              />
            );
          })}

          {exercise.notes ? <Body color="subtext">{exercise.notes}</Body> : null}
          {previousNote ? <Caption color="subtext">{t('workouts.last_time')} {previousNote}</Caption> : null}
          <Input
            value={noteText}
            onChangeText={(value) => { setNoteText(value); setNoteSaveError(false); }}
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

export function WorkoutsScreen() {
  const { colors } = useTheme();
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDayKey, setSelectedDayKey] = useState(TODAY_KEY);
  const [plannerVisible, setPlannerVisible] = useState(false);

  const {
    isLoading,
    displayContext,
    displayExercises,
    displayLogs,
    displayNotes,
    displayPreviousNotes,
    displayPreviousLogs,
    routineId,
    plannerLoading,
    plannerRoutines,
    stepsReachedByDayKey,
    workoutDoneByDayKey,
    handleLog,
    handleSaveNote,
    handleAssignRoutine,
    handleUnassignDay,
    resetDayOpenProbe,
  } = useWorkoutDay(selectedDayKey, plannerVisible, weekOffset);

  useKeyboardAction(t('common.save'), () => Keyboard.dismiss());

  const weekDays = getWeekDays(weekOffset);
  const weekStartKey = toDayKey(weekDays[0]);
  const weekEndKey = toDayKey(weekDays[6]);
  const weekAssignments = useCachedQuery(api.calendar.getAssignmentsForRange, {
    startKey: weekStartKey,
    endKey: weekEndKey,
  });
  const assignedDayKeys = (weekAssignments ?? []).map((entry) => entry.dayKey);

  const goToToday = () => {
    setWeekOffset(0);
    setSelectedDayKey(TODAY_KEY);
  };

  return (
    <>
      <KeyboardAwareScrollView style={{ flex: 1, backgroundColor: 'transparent' }} keyboardShouldPersistTaps="handled" bottomOffset={79} contentContainerStyle={{ padding: 16, gap: 16 }}>
        <Stack space={16}>

          <WeekNav
            weekOffset={weekOffset}
            days={weekDays}
            selectedKey={selectedDayKey}
            assignedDayKeys={assignedDayKeys}
            stepsReachedByDayKey={stepsReachedByDayKey}
            workoutDoneByDayKey={workoutDoneByDayKey}
            onPrev={() => setWeekOffset((value) => value - 1)}
            onNext={() => setWeekOffset((value) => Math.min(value + 1, 0))}
            onSelectDay={(key) => {
              resetDayOpenProbe();
              setSelectedDayKey(key);
            }}
            onDateRangePress={goToToday}
          />

          {!isLoading && displayContext ? (
            <Button
              label={displayContext.routine.name}
              variant="primary"
              fullWidth={false}
              className="self-start max-w-full"
              onPress={() => setPlannerVisible(true)}
            />
          ) : null}

          {isLoading ? <Body color="subtext">{t('workouts.loading_day')}</Body> : null}

          {!isLoading && displayContext === null ? (
            <OrnateCard>
              <EmptyState
                title={t('workouts.day_without_routine')}
                actionLabel={t('workouts.assign_routine')}
                onAction={() => setPlannerVisible(true)}
                containerStyle={{ borderColor: V.gold, borderStyle: 'dashed', backgroundColor: V.creamLight }}
              />
            </OrnateCard>
          ) : null}

          {displayContext ? (
            <OrnateCard>
              <Stack space={12}>
                {displayExercises && displayLogs ? displayExercises.map((exercise) => (
                  <ExerciseCard
                    key={exercise._id}
                    exercise={exercise}
                    logs={displayLogs}
                    dayKey={selectedDayKey}
                    onLog={handleLog}
                    todayNote={displayNotes.find((note) => note.exerciseId === exercise._id)?.notes}
                    previousNote={displayPreviousNotes.find((note) => note.exerciseId === exercise._id)?.notes}
                    onSaveNote={(notes) => handleSaveNote(exercise._id, notes)}
                    previousLogs={displayPreviousLogs}
                  />
                )) : null}
                {displayExercises?.length === 0 ? (
                  <Body color="subtext">{t('workouts.no_exercises_in_routine').replace('{name}', displayContext.routine.name)}</Body>
                ) : null}
              </Stack>
            </OrnateCard>
          ) : null}
        </Stack>
      </KeyboardAwareScrollView>

      <DayPlannerModal
        visible={plannerVisible}
        dayKey={selectedDayKey}
        currentRoutineId={routineId ?? null}
        loading={plannerLoading}
        routines={plannerRoutines}
        onSelectRoutine={handleAssignRoutine}
        onSelectRestDay={handleUnassignDay}
        onClose={() => setPlannerVisible(false)}
      />
    </>
  );
}
