import { useCurrentUserId } from '@/lib/auth';
import { workoutRepository } from '@/lib/repositories';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import type { Workout } from '@/lib/types/fitness';
import { t } from '@/i18n';
import { formatDuration } from '@/shared/utils/numberUtils';
import { ActivityIndicator, FlatList, View } from 'react-native';
import { Body, EmptyState, ThemedCard, TitleM } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useTheme } from '@/shared/ui/theme';
import { useEffect, useState } from 'react';

type WorkoutsCardProps = {
  dayKey?: string;
  hideWhenEmpty?: boolean;
  onWorkoutPress?: (workoutId: string) => void;
};

export function WorkoutsCard({ dayKey, hideWhenEmpty = false, onWorkoutPress }: WorkoutsCardProps) {
  const { colors } = useTheme();
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['fitness_workouts', 'fitness_workout_logs']);
  const [workouts, setWorkouts] = useState<Workout[] | undefined>(undefined);

  useEffect(() => {
    if (!userId) { setWorkouts(undefined); return; }
    let cancelled = false;
    workoutRepository.listWorkouts(userId, { userId, limit: dayKey ? 50 : 10 }).then((data) => {
      if (cancelled) return;
      const filtered = dayKey
        ? data.filter((w) => w.dayKey === dayKey)
        : data;
      setWorkouts(filtered);
    });
    return () => { cancelled = true; };
  }, [userId, dayKey, writeCount]);

  if (workouts === undefined) {
    return (
      <ThemedCard>
        <View className="min-h-24 items-center justify-center gap-3">
          <ActivityIndicator color={colors.primary} />
          <Body color="subtext">{t('common.loading')}</Body>
        </View>
      </ThemedCard>
    );
  }

  if (!workouts || workouts.length === 0) {
    if (hideWhenEmpty) {
      return null;
    }

    return (
      <ThemedCard>
        <TitleM>{t('healthWorkouts.synced_workouts')}</TitleM>
        <View className="mt-3">
          <EmptyState
            title={t('healthWorkouts.no_workouts')}
            description=""
          />
        </View>
      </ThemedCard>
    );
  }

  return (
    <ThemedCard>
      <TitleM>{t('healthWorkouts.synced_workouts')}</TitleM>
      <FlatList
        data={workouts}
        keyExtractor={(item) => item.id}
        scrollEnabled={false}
        contentContainerStyle={{ gap: 8, marginTop: 12 }}
        renderItem={({ item }) => (
          <DataCard
            density="compact"
            title={item.name}
            meta={[
              {
                label: t('healthWorkouts.duration'),
                value: formatDuration(item.durationSeconds),
              },
            ]}
            subtitle={new Date(item.startedAt).toLocaleDateString()}
            onPress={() => onWorkoutPress?.(item.id)}
            accessibilityLabel={item.name}
          />
        )}
      />
    </ThemedCard>
  );
}
