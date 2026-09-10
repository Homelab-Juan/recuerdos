import { DayPlannerModal } from '@/domains/workouts/components/DayPlannerModal';
import { DayStripDatePicker } from '@/domains/workouts/components/DayStripDatePicker';
import { ExerciseCard } from '@/domains/workouts/components/ExerciseCard';
import { WorkoutsCard } from '@/domains/workouts/components/WorkoutsCard';
import { WorkoutDetailModal } from '@/domains/workouts/components/modals/WorkoutDetailModal';
import { useWorkoutDay } from '@/domains/workouts/hooks/useWorkoutDay';
import { t } from '@/i18n';
import { Badge, Body, Button, Caption, Card, IconButton, Input, ThemedCard, TitleM } from '@/shared/ui/components';
import { Screen, Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { dayKeyToDate, getTodayKey } from '@/shared/utils/dateUtils';
import { formatNumber } from '@/shared/utils/numberUtils';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { Pencil, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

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

export function WorkoutsScreen({ gestureHandlerRef }: { gestureHandlerRef?: React.RefObject<unknown> }) {
  const { showConfirm } = useConfirm();
  const { colors } = useTheme();
  const [selectedDayKey, setSelectedDayKey] = useState(() => getTodayKey());
  const [plannerVisible, setPlannerVisible] = useState(false);
  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);
  const [todayKey, setTodayKey] = useState(() => getTodayKey());
  const [stepsGoalEditValue, setStepsGoalEditValue] = useState('');
  const [pastDays, setPastDays] = useState(14);

  const weekOffset = useMemo(() => getWeekOffsetFromDayKey(selectedDayKey), [selectedDayKey]);
  const extendPast = useCallback(() => setPastDays((prev) => prev + 14), []);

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
    medianDailySteps,
    suggestedNextMonthlyDailyGoal,
    monthlyGoalAchieved,
    goalForMonth,
    defaultDailyGoalSteps,
    editingStepsGoal,
    handleSaveStepsGoal,
    handleStartEditingStepsGoal,
    handleLog,
    handleSaveNote,
    handleAssignRoutine,
    handleUnassignDay,
    resetDayOpenProbe,
  } = useWorkoutDay(selectedDayKey, plannerVisible, weekOffset, pastDays);

  useEffect(() => {
    const syncCurrentDay = () => {
      const nextTodayKey = getTodayKey();
      if (nextTodayKey === todayKey) return;

      const wasOnPreviousToday = selectedDayKey === todayKey;
      setTodayKey(nextTodayKey);

      if (wasOnPreviousToday) {
        resetDayOpenProbe();
        setSelectedDayKey(nextTodayKey);
      }
    };

    const intervalId = setInterval(syncCurrentDay, 60_000);
    return () => clearInterval(intervalId);
  }, [todayKey, selectedDayKey, resetDayOpenProbe]);

  const handleSelectDay = useCallback(
    (key: string) => {
      resetDayOpenProbe();
      setSelectedDayKey(key);
    },
    [resetDayOpenProbe],
  );

  const goToToday = useCallback(() => {
    resetDayOpenProbe();
    setTodayKey(getTodayKey());
    setSelectedDayKey(getTodayKey());
  }, [resetDayOpenProbe]);

  useEffect(() => {
    if (editingStepsGoal) {
      const value = goalForMonth ?? defaultDailyGoalSteps;
      setStepsGoalEditValue(value ? String(value) : '');
    }
  }, [editingStepsGoal, goalForMonth, defaultDailyGoalSteps]);

  return (
    <>
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <Stack space={16}>
          <DayStripDatePicker
            selectedDayKey={selectedDayKey}
            stepsReachedByDayKey={stepsReachedByDayKey}
            workoutDoneByDayKey={workoutDoneByDayKey}
            onSelectDay={handleSelectDay}
            onTodayPress={goToToday}
            onExtendPast={extendPast}
            gestureHandlerRef={gestureHandlerRef}
          />

          {editingStepsGoal ? (
            <ThemedCard>
              <Stack space={12}>
                <Caption color="subtext">{t('health.set_monthly_goal')}</Caption>
                <View className="flex-row items-center gap-2">
                  <View style={{ flex: 1 }}>
                    <Input
                      value={stepsGoalEditValue}
                      onChangeText={setStepsGoalEditValue}
                      keyboardType="number-pad"
                      placeholder="10000"
                      autoFocus
                    />
                  </View>
                  <Button
                    variant="edit"
                    fullWidth={false}
                    label={t('common.save')}
                    onPress={() => handleSaveStepsGoal(stepsGoalEditValue)}
                  />
                </View>
              </Stack>
            </ThemedCard>
          ) : (
            <ThemedCard>
              <View className="flex-row items-center justify-between">
                <View className="flex-1 gap-1">
                  <Caption color="subtext">{t('health.set_monthly_goal')}</Caption>
                  <TitleM>{(goalForMonth ?? defaultDailyGoalSteps) ? formatNumber(goalForMonth ?? defaultDailyGoalSteps!) : '--'}</TitleM>
                </View>
                <IconButton
                  icon={<Pencil size={16} />}
                  tone="edit"
                  onPress={handleStartEditingStepsGoal}
                  accessibilityLabel={t('health.set_monthly_goal')}
                />
              </View>
            </ThemedCard>
          )}

          {selectedDayKey <= todayKey ? (
            <ThemedCard>
              <Stack space={12}>
                <View className="flex-row items-center justify-between">
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                    <TitleM style={{ fontSize: 30, lineHeight: 36 }}>{formatNumber(stepsForSelectedDay)}</TitleM>
                    <Caption color="subtext" style={{ fontSize: 17, lineHeight: 22 }}>
                      {t('health.steps_unit_label')}
                    </Caption>
                  </View>
                  {selectedDayKey === todayKey ? <Badge label={`▽ ${stepsGauge.remainingDays}`} tone="neutral" /> : null}
                </View>

                {selectedDayKey === todayKey ? (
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
            <ThemedCard>
              <Pressable onPress={() => setPlannerVisible(true)}>
                <View className="flex-row items-center justify-between">
                  <View style={{ flex: 1, flexShrink: 1 }}>
                    <Body style={{ fontWeight: '600' }}>{displayContext.routine.name}</Body>
                  </View>
                  <IconButton
                    icon={<X size={18} />}
                    tone="danger"
                    accessibilityLabel={t('workouts.unassign_title')}
                    onPress={() => showConfirm({
                      title: t('workouts.unassign_title'),
                      message: t('workouts.unassign_confirm'),
                      confirmLabel: t('workouts.unassign_title'),
                      destructive: true,
                      onConfirm: () => void handleUnassignDay(),
                    })}
                  />
                </View>
              </Pressable>
            </ThemedCard>
          ) : null}

          <WorkoutsCard dayKey={selectedDayKey} hideWhenEmpty onWorkoutPress={setSelectedWorkoutId} />

          {isLoading ? <Body color="subtext">{t('workouts.loading_day')}</Body> : null}

          {!isLoading && displayContext === null ? (
            <ThemedCard>
              <View
                style={{
                  borderColor: colors.border,
                  borderStyle: 'dashed',
                  borderWidth: 1,
                  borderRadius: 8,
                  padding: 16,
                  alignItems: 'center',
                  gap: 12,
                  backgroundColor: colors.card,
                }}
              >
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
                        key={exercise.id}
                        exercise={exercise}
                        logs={displayLogs}
                        dayKey={selectedDayKey}
                        onLog={handleLog}
                        todayNote={displayNotes.find((note) => note.exerciseId === exercise.id)?.notes}
                        previousNote={displayPreviousNotes.find((note) => note.exerciseId === exercise.id)?.notes}
                        onSaveNote={(notes) => handleSaveNote(exercise.id, notes)}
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
      </Screen>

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

      <WorkoutDetailModal
        visible={selectedWorkoutId !== null}
        workoutId={selectedWorkoutId ?? ''}
        onClose={() => setSelectedWorkoutId(null)}
      />
    </>
  );
}

const wsStyles = StyleSheet.create({
  statsCardContent: {
    width: '100%',
    padding: 10,
    marginBottom: 10,
  },
});
