import type { Id } from '@/convex/_generated/dataModel';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { t } from '@/i18n';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { convertKJToKcal, formatDuration } from '@/utils/numberUtils';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { Body, Button, Input, ThemedFrame } from '../../../../ui/components';
import { useTheme } from '../../../../ui/theme';

interface WorkoutDetailModalProps {
  visible: boolean;
  workoutId: string;
  onClose: () => void;
}

export function WorkoutDetailModal({
  visible,
  workoutId,
  onClose,
}: WorkoutDetailModalProps) {
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const [editingUrl, setEditingUrl] = useState('');
  const [editingLugar, setEditingLugar] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Cast the workoutId to the proper type or 'skip'
  const queryArg = workoutId && workoutId !== '' ? { workoutId: workoutId as Id<'workouts'> } : 'skip';

  const workout = useCachedQuery(
    api.health.getWorkoutDetail,
    queryArg,
  );

  const updateUserMeta = useConvexMutation(api.health.updateWorkoutUserMetadata);
  const deleteWorkout = useConvexMutation(api.health.deleteWorkout);

  useEffect(() => {
    if (workout && visible) {
      setEditingUrl(workout.userMetaUrl ?? '');
      setEditingLugar(workout.userMetaLugar ?? '');
      setIsEditing(false);
    }
  }, [workout, visible]);

  const handleSave = async () => {
    if (!workout) return;
    setIsSaving(true);
    try {
      await updateUserMeta({
        workoutId: workout.id,
        url: editingUrl || undefined,
        lugar: editingLugar || undefined,
      });
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!workout) return;
    await deleteWorkout({ workoutId: workout.id });
    onClose();
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }}>
        <View
          style={{
            flex: 1,
            justifyContent: 'flex-end',
            backgroundColor: 'transparent',
          }}
        >
          <ThemedFrame
            style={{
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              maxHeight: Math.min(height * 0.9, 700),
            }}
          >
            {!workout ? (
              <View className="items-center justify-center min-h-40 gap-3">
                <ActivityIndicator color={colors.primary} />
                <Body color="subtext">{t('common.loading')}</Body>
              </View>
            ) : (
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ gap: 16, paddingBottom: 24 }}
              >
                {/* Header */}
                <View className="gap-2">
                  <Body style={{ fontSize: 18, fontWeight: '600' }}>
                    {workout.name}
                  </Body>
                  <Body color="subtext">
                    {new Date(workout.startedAt).toLocaleDateString()}
                  </Body>
                </View>

                {/* HealthKit Data */}
                <View className="gap-3 p-3 border border-gray-200 rounded-lg">
                  <Body style={{ fontWeight: '600' }}>{t('health.title')}</Body>

                  {/* Duration */}
                  <View className="flex-row justify-between items-center">
                    <Body color="subtext">{t('healthWorkouts.duration')}</Body>
                    <Body>
                      {formatDuration(workout.durationSeconds)}
                    </Body>
                  </View>

                  {/* Active Energy */}
                  {workout.activeEnergyKJ !== undefined && (
                    <View className="flex-row justify-between items-center">
                      <Body color="subtext">{t('healthWorkouts.active_energy')}</Body>
                      <Body>
                        {convertKJToKcal(workout.activeEnergyKJ)} kcal
                      </Body>
                    </View>
                  )}

                  {/* Heart Rate Data */}
                  {workout.avgHeartRate !== undefined && (
                    <View className="flex-row justify-between items-center">
                      <Body color="subtext">{t('healthWorkouts.avg_heart_rate')}</Body>
                      <Body>
                        {Math.round(workout.avgHeartRate)} bpm
                      </Body>
                    </View>
                  )}

                  {workout.maxHeartRate !== undefined && (
                    <View className="flex-row justify-between items-center">
                      <Body color="subtext">{t('healthWorkouts.max_heart_rate')}</Body>
                      <Body>
                        {Math.round(workout.maxHeartRate)} bpm
                      </Body>
                    </View>
                  )}

                  {workout.minHeartRate !== undefined && (
                    <View className="flex-row justify-between items-center">
                      <Body color="subtext">{t('healthWorkouts.min_heart_rate')}</Body>
                      <Body>
                        {Math.round(workout.minHeartRate)} bpm
                      </Body>
                    </View>
                  )}
                </View>

                {/* User Metadata - Editable */}
                {isEditing ? (
                  <View className="gap-3 p-3 border border-gray-200 rounded-lg">
                    <Body style={{ fontWeight: '600' }}>{t('common.edit')}</Body>

                    <View className="gap-1">
                      <Body color="subtext">{t('healthWorkouts.video_url')}</Body>
                      <Input
                        placeholder={t('healthWorkouts.video_url')}
                        value={editingUrl}
                        onChangeText={setEditingUrl}
                        editable={!isSaving}
                      />
                    </View>

                    <View className="gap-1">
                      <Body color="subtext">{t('healthWorkouts.location')}</Body>
                      <Input
                        placeholder={t('healthWorkouts.location')}
                        value={editingLugar}
                        onChangeText={setEditingLugar}
                        editable={!isSaving}
                      />
                    </View>

                    <View className="flex-row gap-2 mt-2">
                      <View className="flex-1">
                        <Button
                          label={t('common.cancel')}
                          onPress={() => {
                            setIsEditing(false);
                            setEditingUrl(workout.userMetaUrl ?? '');
                            setEditingLugar(workout.userMetaLugar ?? '');
                          }}
                          variant="secondary"
                          disabled={isSaving}
                        />
                      </View>
                      <View className="flex-1">
                        <Button
                          label={t('common.save')}
                          onPress={() => void handleSave()}
                          variant="secondary"
                          disabled={isSaving}
                        />
                      </View>
                    </View>
                  </View>
                ) : (
                  <>
                    {(workout.userMetaUrl || workout.userMetaLugar) && (
                      <View className="gap-2 p-3 border border-gray-200 rounded-lg">
                        {workout.userMetaUrl && (
                          <View>
                            <Body color="subtext">{t('healthWorkouts.video_url')}</Body>
                            <Pressable>
                              <Body
                                style={{ color: colors.primary, textDecorationLine: 'underline' }}
                                numberOfLines={1}
                              >
                                {workout.userMetaUrl}
                              </Body>
                            </Pressable>
                          </View>
                        )}
                        {workout.userMetaLugar && (
                          <View>
                            <Body color="subtext">{t('healthWorkouts.location')}</Body>
                            <Body>{workout.userMetaLugar}</Body>
                          </View>
                        )}
                      </View>
                    )}

                    <Button
                      label={t('common.edit')}
                      onPress={() => setIsEditing(true)}
                      variant="secondary"
                    />
                  </>
                )}

                {/* Delete Button */}
                <Button
                  label={t('healthWorkouts.delete_workout')}
                  onPress={() => void handleDelete()}
                  variant="danger"
                />

                {/* Close Button */}
                <Button
                  label={t('common.close')}
                  onPress={onClose}
                  variant="secondary"
                />
              </ScrollView>
            )}
          </ThemedFrame>
        </View>
      </View>
    </Modal>
  );
}
