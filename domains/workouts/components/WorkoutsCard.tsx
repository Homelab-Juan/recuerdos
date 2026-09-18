import { t } from '@/i18n';
import { formatDuration } from '@/shared/utils/numberUtils';
import { ActivityIndicator, FlatList, View } from 'react-native';
import { Body, EmptyState, ThemedCard, TitleM, useSwipeableTab } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useTheme } from '@/shared/ui/theme';
import type { Workout } from '@/lib/types/fitness';
import { useWorkoutList } from '../hooks/useWorkoutList';

type WorkoutsCardProps = {
  dayKey?: string;
  hideWhenEmpty?: boolean;
  onWorkoutPress?: (workout: Workout) => void;
};

export function WorkoutsCard({ dayKey, hideWhenEmpty = false, onWorkoutPress }: WorkoutsCardProps) {
  // useTheme remainder: ActivityIndicator `color` takes a JS string.
  const { colors } = useTheme();
  const { refreshKey, writeCount } = useSwipeableTab(['fitness_workouts']);
  // The day predicate is pushed to the repository via useWorkoutList so days
  // past the list cap cannot silently empty (S-A §3.4).
  const listResult = useWorkoutList(dayKey ? 90 : 10, `${refreshKey}:${writeCount}`, dayKey);
  const workouts = listResult.data;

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
            onPress={() => onWorkoutPress?.(item)}
            accessibilityLabel={item.name}
          />
        )}
      />
    </ThemedCard>
  );
}
