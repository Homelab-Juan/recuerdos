import { DayPlannerModal } from '@/components/ui/DayPlannerModal';
import { useKeyboardAction } from '@/components/ui/KeyboardToolbar';
import { TODAY_KEY, useWorkoutDay } from '@/features/workouts/hooks/useWorkoutDay';
import type { Exercise, Log } from '@/features/workouts/types/workout.types';
import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/src/hooks/useCachedQuery';
import { t } from '@/src/i18n';
import { Badge, Body, Button, Caption, Card, Divider, Input, ThemedCard, ThemedFrame, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { V } from '@/ui/theme/victorianTokens';
import { dayKeyToDate, getWeekDays, toDayKey } from '@/utils/dateUtils';

import { formatNumber, parseLocalizedDecimal } from '@/utils/numberUtils';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, StyleSheet, Text, View, type ViewToken } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';



const CARD_WIDTH = 54;
const CARD_GAP = 7;
const CARD_STRIDE = CARD_WIDTH + CARD_GAP;
const WINDOW_SIZE = 4;
const INITIAL_PAST_DAYS = 365;
const FUTURE_DAYS = 7;
const PREPEND_CHUNK_DAYS = 30;

function shiftDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(date.getDate() + days);
  return next;
}

function makeDateRange(start: Date, end: Date): Date[] {
  const arr: Date[] = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    arr.push(new Date(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return arr;
}

function formatDayLabel(date: Date): string {
  return date.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
}

function getWeekOffsetFromDayKey(dayKey: string): number {
  const selected = dayKeyToDate(dayKey);
  const today = new Date();
  const getMonday = (d: Date) => {
    const monday = new Date(d);
    monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    monday.setHours(0, 0, 0, 0);
    return monday;
  };
  const diffMs = getMonday(selected).getTime() - getMonday(today).getTime();
  return Math.round(diffMs / (7 * 24 * 60 * 60 * 1000));
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// DayCard achievement tiers
//
//  none     → plain single border (V.gold)
//  partial  → steps only OR workout only → double border (outer + mid ring)
//  full     → steps AND workout → triple border + corner rosettes
//
// The selected state overrides border colour to colors.primary but keeps
// the same structural depth so the achievement is still readable.
// ---------------------------------------------------------------------------

type AchievementTier = 'none' | 'partial' | 'full';

function getAchievementTier(stepsReached: boolean, workoutDone: boolean): AchievementTier {
  if (stepsReached && workoutDone) return 'full';
  if (stepsReached || workoutDone) return 'partial';
  return 'none';
}

type DayCardProps = {
  date: Date;
  isSelected: boolean;
  isToday: boolean;
  isFuture: boolean;
  stepsReached: boolean;
  workoutDone: boolean;
  onPress: (key: string) => void;
  onLongPress: () => void;
};

const DayCard = function DayCard({
  date,
  isSelected,
  isToday,
  isFuture,
  stepsReached,
  workoutDone,
  onPress,
  onLongPress,
}: DayCardProps) {
  const { colors, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const dayKey = toDayKey(date);
  const tier = getAchievementTier(stepsReached, workoutDone);

  const isPast = !isFuture && !isToday;
  const opacity = isPast && !isSelected ? 0.62 : 1;

  // Border colours shift when selected; theme border otherwise
  const outerBorderColor = isSelected ? colors.primary : colors.border;
  const midBorderColor   = isSelected ? colors.primary : colors.border;
  const innerBorderColor = isSelected ? colors.primary : colors.border;

  const backgroundColor = isSelected ? colors.actionEdit : colors.card;
  const textColor       = isSelected ? colors.text : colors.subtext;

  // All tiers share the same outer Pressable dimensions.
  // Border rings are rendered as absolute-positioned overlays so they never
  // consume layout space or shrink the content area.
  const CARD_HEIGHT = 58;
  const BORDER_RADIUS = 8;

  const rings = isModern || tier === 'none' ? null : tier === 'partial' ? (
    // Double border: one absolute ring inset by 2px
    <View pointerEvents="none" style={{
      ...StyleSheet.absoluteFillObject,
      borderWidth: 1,
      borderColor: midBorderColor,
      borderRadius: BORDER_RADIUS - 2,
      margin: 2,
    }} />
  ) : (
    // Triple border: two absolute rings inset by 2px and 4px
    <>
      <View pointerEvents="none" style={{
        ...StyleSheet.absoluteFillObject,
        borderWidth: 1,
        borderColor: midBorderColor,
        borderRadius: BORDER_RADIUS - 2,
        margin: 2,
      }} />
      <View pointerEvents="none" style={{
        ...StyleSheet.absoluteFillObject,
        borderWidth: 1,
        borderColor: innerBorderColor,
        borderRadius: BORDER_RADIUS - 4,
        margin: 4,
      }} />
      {/* corner rosettes */}
      {(['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const).map((pos) => (
        <View
          key={pos}
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: 5, height: 5, borderRadius: 3,
            backgroundColor: V.goldDark,
            borderWidth: 1, borderColor: V.gold,
            opacity: 0.85,
            ...(pos === 'topLeft'     ? { top: 2, left: 2 }     : {}),
            ...(pos === 'topRight'    ? { top: 2, right: 2 }    : {}),
            ...(pos === 'bottomLeft'  ? { bottom: 2, left: 2 }  : {}),
            ...(pos === 'bottomRight' ? { bottom: 2, right: 2 } : {}),
          }}
        />
      ))}
    </>
  );

  return (
    <Pressable
      onPress={() => onPress(dayKey)}
      onLongPress={onLongPress}
      style={{
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        marginRight: CARD_GAP,
        borderRadius: BORDER_RADIUS,
        borderWidth: tier === 'none' ? (isSelected ? 2 : 1) : 2,
        borderColor: outerBorderColor,
        backgroundColor,
        alignItems: 'center',
        justifyContent: 'center',
        opacity,
      }}
    >
      {rings}
      <Text style={{ color: textColor, fontSize: 12, fontFamily: 'Georgia' }}>
        {date.toLocaleDateString('es-ES', { weekday: 'short' })}
      </Text>
      <Text style={{ fontWeight: '700', fontSize: 16, color: textColor, fontFamily: 'Georgia' }}>
        {date.getDate()}
      </Text>

    </Pressable>
  );
};

// ---------------------------------------------------------------------------
// DayStripDatePicker
// ---------------------------------------------------------------------------

type DayStripDatePickerProps = {
  selectedDayKey: string;
  assignedDayKeys: string[];
  stepsReachedByDayKey: Record<string, boolean>;
  workoutDoneByDayKey: Record<string, boolean>;
  onSelectDay: (key: string) => void;
  onTodayPress?: () => void;
};

function DayStripDatePicker({
  selectedDayKey,
  assignedDayKeys,
  stepsReachedByDayKey,
  workoutDoneByDayKey,
  onSelectDay,
  onTodayPress,
}: DayStripDatePickerProps) {
  const [dates, setDates] = useState<Date[]>(() => {
    const today = new Date();
    return makeDateRange(shiftDays(today, -INITIAL_PAST_DAYS), shiftDays(today, FUTURE_DAYS));
  });

  const [visibleStartIndex, setVisibleStartIndex] = useState(0);

  const listRef = useRef<FlatList<Date> | null>(null);
  const initializedRef = useRef(false);
  const isPrependingRef = useRef(false);
  const datesRef = useRef<Date[]>(dates);


  useEffect(() => {
    datesRef.current = dates;
  }, [dates]);

  const todayIndex = useMemo(
    () => dates.findIndex((d) => toDayKey(d) === TODAY_KEY),
    [dates],
  );

  const maxStartIndex = useMemo(
    () => Math.max(0, todayIndex + FUTURE_DAYS - (WINDOW_SIZE - 1)),
    [todayIndex],
  );

  // Scroll to default position (today - 2) on first render
  useEffect(() => {
    if (initializedRef.current || todayIndex === -1) return;
    const initialIndex = Math.max(0, todayIndex - 2);
    setVisibleStartIndex(initialIndex);
    listRef.current?.scrollToIndex({ index: initialIndex, animated: false });
    initializedRef.current = true;
  }, [todayIndex]);

  // Scroll back to today when selectedDayKey changes to TODAY_KEY
  // (e.g. long press on any card)
  useEffect(() => {
    if (selectedDayKey !== TODAY_KEY || todayIndex === -1) return;
    const targetIndex = Math.max(0, todayIndex - 2);
    setVisibleStartIndex(targetIndex);
    listRef.current?.scrollToIndex({ index: targetIndex, animated: true });
  }, [selectedDayKey, todayIndex]);

  // Derived range label — no state/effect needed
  const rangeLabel = useMemo(() => {
    const start = dates[visibleStartIndex];
    const end = dates[Math.min(dates.length - 1, visibleStartIndex + WINDOW_SIZE - 1)];
    if (!start || !end) return '';
    return `${formatDayLabel(start)} – ${formatDayLabel(end)}`;
  }, [dates, visibleStartIndex]);

  const prependPastDates = useCallback(() => {
    if (isPrependingRef.current) return;
    const firstDate = datesRef.current[0];
    if (!firstDate) return;

    isPrependingRef.current = true;
    const newDates = makeDateRange(
      shiftDays(firstDate, -PREPEND_CHUNK_DAYS),
      shiftDays(firstDate, -1),
    );

    setDates((prev) => [...newDates, ...prev]);
    setVisibleStartIndex((prev) => {
      const next = prev + newDates.length;
      requestAnimationFrame(() => {
        listRef.current?.scrollToIndex({ index: next, animated: false });
        isPrependingRef.current = false;
      });
      return next;
    });
  }, []);

  // Keep a stable ref to prependPastDates so onViewableItemsChanged never goes stale
  const prependRef = useRef(prependPastDates);
  useEffect(() => {
    prependRef.current = prependPastDates;
  }, [prependPastDates]);

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    if (!viewableItems?.length) return;
    const indexes = viewableItems
      .map((item) => item.index)
      .filter((i): i is number => typeof i === 'number')
      .sort((a, b) => a - b);
    if (!indexes.length) return;

    const first = indexes[0];
    setVisibleStartIndex(first);

    if (first <= 2) {
      prependRef.current();
    }
  }).current;

  const handlePageShift = useCallback(
    (direction: 'prev' | 'next') => {
      setVisibleStartIndex((prev) => {
        const target =
          direction === 'prev'
            ? Math.max(0, prev - WINDOW_SIZE)
            : Math.min(maxStartIndex, prev + WINDOW_SIZE);
        listRef.current?.scrollToIndex({ index: target, animated: true });
        return target;
      });
    },
    [maxStartIndex],
  );

  const renderItem = useCallback(
    ({ item }: { item: Date }) => {
      const dayKey = toDayKey(item);
      return (
        <DayCard
          date={item}
          isSelected={dayKey === selectedDayKey}
          isToday={dayKey === TODAY_KEY}
          isFuture={dayKey > TODAY_KEY}
          stepsReached={Boolean(stepsReachedByDayKey[dayKey])}
          workoutDone={Boolean(workoutDoneByDayKey[dayKey])}
          onPress={onSelectDay}
          onLongPress={onTodayPress ?? (() => {})}
        />
      );
    },
    [selectedDayKey, stepsReachedByDayKey, workoutDoneByDayKey, onSelectDay, onTodayPress],
  );

  const getItemLayout = useCallback(
    (_: unknown, index: number) => ({
      length: CARD_STRIDE,
      offset: CARD_STRIDE * index,
      index,
    }),
    [],
  );

  const keyExtractor = useCallback((item: Date) => toDayKey(item), []);

  return (
    <ThemedFrame>
      <FlatList
        ref={listRef}
        data={dates}
        horizontal
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={CARD_STRIDE}
        snapToAlignment="start"
        contentContainerStyle={{ paddingHorizontal: CARD_GAP / 2 }}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        getItemLayout={getItemLayout}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={{ itemVisiblePercentThreshold: 50 }}
      />
    </ThemedFrame>
  );
}

// ---------------------------------------------------------------------------
// SetRow
// ---------------------------------------------------------------------------

function SetRow({
  setNumber,
  showSetNumber = true,
  initialReps,
  initialWeight,
  onLog,
  sideLabel,
  prevReps,
  prevWeight,
}: {
  setNumber: number | null;
  showSetNumber?: boolean;
  initialReps: string;
  initialWeight: string;
  onLog: (reps: number, weight: number) => Promise<unknown>;
  sideLabel?: string;
  prevReps?: string;
  prevWeight?: string;
}) {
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
          <Body style={{ fontWeight: '700', fontSize: 18 }}>
            {setNumber !== null ? String(setNumber) : ''}
          </Body>
        </View>
      ) : null}
      {sideLabel ? (
        <View style={{ width: 34, alignItems: 'center', justifyContent: 'center' }}>
          <Badge label={sideLabel} tone="primary" />
        </View>
      ) : null}
      <View className="flex-1" style={{ position: 'relative' }}>
        <Input
          value={reps}
          onChangeText={setReps}
          onFocus={() => { repsFocused.current = true; }}
          onBlur={() => { repsFocused.current = false; void commit(); }}
          keyboardType="number-pad"
          placeholder={prevReps ? '' : '—'}
          placeholderTextColor={V.textMuted}
          style={{ fontSize: 16, textAlign: 'center' }}
        />
        {!reps && prevReps ? (
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 16, color: V.textMuted, opacity: 0.45, fontFamily: 'Georgia' }}>{prevReps}</Text>
          </View>
        ) : null}
      </View>
      <View className="flex-1" style={{ position: 'relative' }}>
        <Input
          value={weight}
          onChangeText={setWeight}
          onFocus={() => { weightFocused.current = true; }}
          onBlur={() => { weightFocused.current = false; void commit(); }}
          keyboardType="decimal-pad"
          placeholder={prevWeight ? '' : '—'}
          placeholderTextColor={V.textMuted}
          style={{ fontSize: 16, textAlign: 'center' }}
        />
        {!weight && prevWeight ? (
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 16, color: V.textMuted, opacity: 0.45, fontFamily: 'Georgia' }}>{prevWeight}</Text>
          </View>
        ) : null}
      </View>
      <View style={{ width: 24, alignItems: 'center' }}>
        {saving ? (
          <ActivityIndicator size="small" color={colors.subtext} />
        ) : (
          <>
            <Animated.Text style={[{ position: 'absolute', color: colors.success, fontWeight: '700' }, savedStyle]}>✓</Animated.Text>
            <Animated.Text style={[{ position: 'absolute', color: colors.danger, fontWeight: '700' }, errorStyle]}>✗</Animated.Text>
          </>
        )}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// ExerciseCard
// ---------------------------------------------------------------------------

const ExerciseCard = React.memo(function ExerciseCard({
  exercise,
  logs,
  dayKey,
  onLog,
  todayNote,
  previousNote,
  onSaveNote,
  previousLogs,
}: {
  exercise: Exercise;
  logs: Log[];
  dayKey: string;
  onLog: (exerciseId: Id<'exercises'>, setNumber: number, reps: number, weight: number, side?: 'left' | 'right') => Promise<unknown>;
  todayNote?: string;
  previousNote?: string;
  onSaveNote: (notes: string) => Promise<unknown>;
  previousLogs?: Log[];
}) {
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
  const bodyStyle = useAnimatedStyle(() => ({
    opacity: openProgress.value,
    maxHeight: openProgress.value * expandedHeight,
    overflow: 'hidden',
  }));

  return (
    <Card>
      <Pressable onPress={toggle}>
        <View className="flex-row items-center gap-3">
          <View className="flex-1 gap-1">
            <TitleM>{exercise.name}</TitleM>
            <Caption color="subtext">{exercise.sets} × {exercise.reps}</Caption>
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
          {previousNote ? (
            <Caption color="subtext">{t('workouts.last_time')} {previousNote}</Caption>
          ) : null}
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

// ---------------------------------------------------------------------------
// WorkoutsScreen
// ---------------------------------------------------------------------------

export function WorkoutsScreen() {
  const { colors } = useTheme();
  const [selectedDayKey, setSelectedDayKey] = useState(TODAY_KEY);
  const [plannerVisible, setPlannerVisible] = useState(false);

  const weekOffset = useMemo(() => getWeekOffsetFromDayKey(selectedDayKey), [selectedDayKey]);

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
    stepsForSelectedDay,
    stepsGauge,
    stepsRemaining,
    medianDailySteps,
    suggestedNextMonthlyDailyGoal,
    monthlyGoalAchieved,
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

  // Memoised to avoid a new array reference every render
  const assignedDayKeys = useMemo(
    () => (weekAssignments ?? []).map((entry) => entry.dayKey),
    [weekAssignments],
  );

  const handleSelectDay = useCallback((key: string) => {
    resetDayOpenProbe();
    setSelectedDayKey(key);
  }, [resetDayOpenProbe]);

  const goToToday = useCallback(() => {
    setSelectedDayKey(TODAY_KEY);
  }, []);

  return (
    <>
      <KeyboardAwareScrollView
        style={{ flex: 1, backgroundColor: 'transparent' }}
        keyboardShouldPersistTaps="handled"
        bottomOffset={79}
        contentContainerStyle={{ padding: 16, gap: 16 }}
      >
        <Stack space={16}>
          <DayStripDatePicker
            selectedDayKey={selectedDayKey}
            assignedDayKeys={assignedDayKeys}
            stepsReachedByDayKey={stepsReachedByDayKey}
            workoutDoneByDayKey={workoutDoneByDayKey}
            onSelectDay={handleSelectDay}
            onTodayPress={goToToday}
          />

          {selectedDayKey <= TODAY_KEY ? (
            <ThemedCard>
              <Stack space={12}>
                <View className="flex-row items-center justify-between">
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                    <TitleM style={{ fontSize: 30, lineHeight: 36 }}>{formatNumber(stepsForSelectedDay)}</TitleM>
                    <Caption color="subtext" style={{ fontSize: 17, lineHeight: 22 }}>{t('health.steps_unit_label')}</Caption>
                  </View>
                  {selectedDayKey === TODAY_KEY ? (
                    <Badge
                      label={`▽ ${stepsGauge.remainingDays}`}
                      tone="neutral"
                    />
                  ) : null}
                </View>

              {selectedDayKey === TODAY_KEY ? (
                <View className="flex-col gap-2">
                      {stepsGauge.requiredDailySteps > 0 ? (
                        <Card style={wsStyles.statsCardContent}>
                          <View className="flex-row items-center justify-between">
                            <Caption color="subtext">{t('health.required_daily_steps')}</Caption>
                            <TitleM>{formatNumber(Math.round(stepsGauge.requiredDailySteps))}</TitleM>
                          </View>
                        </Card>
                      ) : null}

                      {stepsGauge.remainingMonthlySteps > 0 ? (
                        <Card style={wsStyles.statsCardContent}>
                          <View className="flex-row items-center justify-between">
                            <Caption color="subtext">{t('health.remaining_steps')}</Caption>
                            <TitleM>{formatNumber(Math.round(stepsGauge.remainingMonthlySteps))}</TitleM>
                          </View>
                        </Card>
                      ) : null}

                      {monthlyGoalAchieved && medianDailySteps !== undefined ? (
                        <View style={{ flexDirection: 'column' }}>
                          <Card style={wsStyles.statsCardContent}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                              <Caption color="subtext">{t('health.current_median_daily_steps')}</Caption>
                              <TitleM>{formatNumber(Math.round(medianDailySteps))}</TitleM>
                            </View>
                          </Card>

                          <Card style={wsStyles.statsCardContent}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                              <Caption color="subtext">{t('health.suggested_next_month_goal')}</Caption>
                              <TitleM>{formatNumber(suggestedNextMonthlyDailyGoal ?? 0)}</TitleM>
                            </View>
                          </Card>
                        </View>
                      ) : null}
                </View>
              ) : null}
            </Stack>
          </ThemedCard>
          ) : null}

          {!isLoading && displayContext ? (
            <Button
              label={displayContext.routine.name}
              fullWidth={false}
              onPress={() => setPlannerVisible(true)}
              variant="edit"
              style={{ paddingHorizontal: 14, paddingVertical: 9, alignSelf: 'center', maxWidth: '100%' }}
            />
          ) : null}

          {isLoading ? <Body color="subtext">{t('workouts.loading_day')}</Body> : null}

          {!isLoading && displayContext === null ? (
            <ThemedCard>
              <View style={{ borderColor: colors.border, borderStyle: 'dashed', borderWidth: 1, borderRadius: 8, padding: 16, alignItems: 'center', gap: 12, backgroundColor: colors.card }}>
                <Body>{t('workouts.day_without_routine')}</Body>
                <Button
                  label={t('workouts.assign_routine')}
                  fullWidth={false}
                  onPress={() => setPlannerVisible(true)}
                  variant="edit"
                  style={{ paddingHorizontal: 14, paddingVertical: 9, alignSelf: 'center' }}
                />
              </View>
            </ThemedCard>
          ) : null}

          {displayContext ? (
            <ThemedCard>
              <Stack space={12}>
                {displayExercises && displayLogs
                  ? displayExercises.map((exercise) => (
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
                  ))
                  : null}
                {displayExercises?.length === 0 ? (
                  <Body color="subtext">
                    {t('workouts.no_exercises_in_routine').replace('{name}', displayContext.routine.name)}
                  </Body>
                ) : null}
              </Stack>
            </ThemedCard>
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

const wsStyles = StyleSheet.create({
  statsBox: {
    width: '48%',
    padding: 10,
    marginBottom: 10,
  },
  statsCardContent: {
    width: '100%',
    padding: 10,
    marginBottom: 10,
  },
});
