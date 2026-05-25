import { t } from '@/i18n';
import { Body, Button, Section, ThemedCard, ThemedFrame, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { ScrollView, View } from 'react-native';
import { IngestionSecretCard } from './components/IngestionSecretCard';
import { ProfileCard } from './components/ProfileCard';
import { ThemeSelector } from './components/ThemeSelector';
import { useUserSettings } from './hooks/useUserSettings';

export function SettingsScreen() {
  const { colors, themeName, setTheme, availableThemes } = useTheme();
  const {
    user,
    initials,
    isSigningOut,
    handleSignOut,
    ingestionSecret,
    isGeneratingSecret,
    isRegeneratingSecret,
    copySecret,
    regenerateSecret,
    runMigration,
    migrateHealthEvents,
    migrateFitnessRoutines,
    migrateFitnessExercises,
    migrateFitnessCalendar,
    migrateFitnessLogs,
    migrateFitnessNotes,
    migrateFitnessWorkouts,
  } = useUserSettings();

  if (!user) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <Body>{t('user.loading_info')}</Body>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 28 }}
        keyboardShouldPersistTaps="handled"
      >
        <Stack space={16}>
          <ThemedFrame>
            <ProfileCard
              name={user.name}
              email={user.email}
              image={user.image}
              initials={initials}
            />
          </ThemedFrame>

          <Section title={t('settings.theme_title')}>
            <ThemedCard>
              <ThemeSelector
                currentTheme={themeName}
                availableThemes={availableThemes}
                onThemeChange={setTheme}
              />
            </ThemedCard>
          </Section>

          <Section title={t('settings.external_secret_title')}>
            <ThemedCard>
              <IngestionSecretCard
                secret={ingestionSecret}
                isGenerating={isGeneratingSecret}
                isRegenerating={isRegeneratingSecret}
                onCopy={() => void copySecret()}
                onRegenerate={regenerateSecret}
              />
            </ThemedCard>
          </Section>

          <Section title="Developer">
            <ThemedCard>
              <Stack space={12}>
                <TitleM>Health</TitleM>
                <Button
                  label="Migrar trackerEvents → health_events"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => runMigration(
                    'Migrar eventos de salud',
                    'Copia los datos de trackerEvents a la nueva tabla health_events. Solo afecta a tus datos.',
                    () => migrateHealthEvents({}),
                  )}
                />

                <TitleM>Fitness — Ejecutar en orden</TitleM>
                <Button
                  label="1. Migrar routines → fitness_routines"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => runMigration(
                    'Migrar rutinas',
                    'Copia tus rutinas a la nueva tabla fitness_routines.',
                    () => migrateFitnessRoutines({}),
                  )}
                />
                <Button
                  label="2. Migrar exercises → fitness_exercises"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => runMigration(
                    'Migrar ejercicios',
                    'Copia tus ejercicios a fitness_exercises. Requiere que las rutinas ya estén migradas.',
                    () => migrateFitnessExercises({}),
                  )}
                />
                <Button
                  label="3. Migrar calendarAssignments"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => runMigration(
                    'Migrar asignaciones de calendario',
                    'Copia las asignaciones del calendario. Requiere rutinas y ejercicios migrados.',
                    () => migrateFitnessCalendar({}),
                  )}
                />
                <Button
                  label="4. Migrar workoutLogs"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => runMigration(
                    'Migrar logs de entrenamiento',
                    'Copia los logs a fitness_workout_logs. Requiere ejercicios migrados.',
                    () => migrateFitnessLogs({}),
                  )}
                />
                <Button
                  label="5. Migrar exerciseNotes"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => runMigration(
                    'Migrar notas de ejercicios',
                    'Copia las notas a fitness_exercise_notes. Requiere ejercicios migrados.',
                    () => migrateFitnessNotes({}),
                  )}
                />
                <Button
                  label="6. Migrar workouts (HealthKit)"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => runMigration(
                    'Migrar workouts',
                    'Copia los workouts de HealthKit a fitness_workouts.',
                    () => migrateFitnessWorkouts({}),
                  )}
                />
              </Stack>
            </ThemedCard>
          </Section>

          <ThemedCard>
            <Button
              label={t('auth.sign_out')}
              variant="danger"
              onPress={() => void handleSignOut()}
              disabled={isSigningOut}
            />
          </ThemedCard>
        </Stack>
      </ScrollView>
    </View>
  );
}
