import { useCachedQuery } from '@/hooks/useCachedQuery';
import { t } from '@/i18n';
import { api } from '@/lib/convex/queries';
import { formatDuration } from '@/utils/numberUtils';
import React, { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, View } from 'react-native';
import { Body, Caption, EmptyState, ThemedCard, TitleM } from '../../../../ui/components';
import { useTheme } from '../../../../ui/theme';
import { WorkoutDetailModal } from '../../../health/components/modals/WorkoutDetailModal';

type WorkoutsCardProps = {
  dayKey?: string;
  hideWhenEmpty?: boolean;
};

export function WorkoutsCard({ dayKey, hideWhenEmpty = false }: WorkoutsCardProps) {
  const { colors } = useTheme();
  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);

  const workouts = useCachedQuery(
    api.health.getWorkoutsForUser,
    dayKey
      ? { dayKey, limit: 50 }
      : { limit: 10 },
  );

  const handleWorkoutPress = (workoutId: string) => {
    setSelectedWorkoutId(workoutId);
  };

  const closeDetail = () => {
    setSelectedWorkoutId(null);
  };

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
    <>
      <ThemedCard>
        <TitleM>{t('healthWorkouts.synced_workouts')}</TitleM>
        <FlatList
          data={workouts}
          keyExtractor={(item) => item.id}
          scrollEnabled={false}
          contentContainerStyle={{ gap: 8, marginTop: 12 }}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => handleWorkoutPress(item.id)}
              style={({ pressed }) => [
                {
                  paddingVertical: 12,
                  paddingHorizontal: 12,
                  borderRadius: 8,
                  backgroundColor: pressed ? colors.background : colors.card,
                  borderWidth: 1,
                  borderColor: colors.border,
                },
              ]}
            >
              <View className="gap-1">
                <Body style={{ fontWeight: '600' }}>
                  {item.name}
                </Body>
                <View className="flex-row gap-2">
                  <Caption color="subtext">
                    {new Date(item.startedAt).toLocaleDateString()}
                  </Caption>
                  <Caption color="subtext">
                    •
                  </Caption>
                  <Caption color="subtext">
                    {formatDuration(item.durationSeconds)}
                  </Caption>
                </View>
              </View>
            </Pressable>
          )}
        />
      </ThemedCard>

      <WorkoutDetailModal
        visible={selectedWorkoutId !== null}
        workoutId={selectedWorkoutId ?? ''}
        onClose={closeDetail}
      />
    </>
  );
}
