import { DayPlannerModal } from '@/components/ui/DayPlannerModal';
import { useKeyboardAction } from '@/components/ui/KeyboardToolbar';
import { DayStripDatePicker } from '@/domains/workouts/components/DayStripDatePicker';
import { ExerciseCard } from '@/domains/workouts/components/ExerciseCard';
import { TODAY_KEY, useWorkoutDay } from '@/domains/workouts/hooks/useWorkoutDay';
import { t } from '@/i18n';
import { Badge, Body, Button, Caption, Card, ThemedCard, TitleM } from '@/ui/components';
import { Screen, Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { dayKeyToDate } from '@/utils/dateUtils';
import { formatNumber } from '@/utils/numberUtils';
import React, { useCallback, useMemo, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';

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

  const handleSelectDay = useCallback(
    (key: string) => {
      resetDayOpenProbe();
      setSelectedDayKey(key);
    },
    [resetDayOpenProbe],
  );

  const goToToday = useCallback(() => {
    setSelectedDayKey(TODAY_KEY);
  }, []);

  return (
    <>
      <Screen scrollable keyboardAware bottomOffset={79}>
        <Stack space={16}>
          <DayStripDatePicker
            selectedDayKey={selectedDayKey}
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
                    <Caption color="subtext" style={{ fontSize: 17, lineHeight: 22 }}>
                      {t('health.steps_unit_label')}
                    </Caption>
                  </View>
                  {selectedDayKey === TODAY_KEY ? <Badge label={`▽ ${stepsGauge.remainingDays}`} tone="neutral" /> : null}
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
