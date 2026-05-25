import type { Id } from '@/convex/_generated/dataModel';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { t } from '@/i18n';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { convertKJToKcal, formatDuration } from '@/utils/numberUtils';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, useWindowDimensions, View } from 'react-native';
import { Body, Button, Input, SharedEditorModal } from '../../../../ui/components';
import { useTheme } from '../../../../ui/theme';

interface WorkoutDetailModalProps {
  visible: boolean;
  workoutId: string;
  onClose: () => void;
}

function formatHeaderDate(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yy = String(date.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
}

function extractYouTubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();

    if (host.includes('youtu.be')) {
      const id = parsed.pathname.replace(/^\//, '').split('/')[0];
      return id || null;
    }

    if (host.includes('youtube.com')) {
      const fromQuery = parsed.searchParams.get('v');
      if (fromQuery) return fromQuery;

      const parts = parsed.pathname.split('/').filter(Boolean);
      const embedIndex = parts.findIndex((part) => part === 'embed' || part === 'shorts');
      if (embedIndex >= 0 && parts[embedIndex + 1]) return parts[embedIndex + 1];
    }

    return null;
  } catch {
    return null;
  }
}

export function WorkoutDetailModal({
  visible,
  workoutId,
  onClose,
}: WorkoutDetailModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [editingUrl, setEditingUrl] = useState('');
  const [editingLugar, setEditingLugar] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [youtubeTitle, setYoutubeTitle] = useState<string | null>(null);

  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(280, windowWidth - horizontalPadding * 2));
  const maxAvailableHeight = Math.max(240, windowHeight - 24);

  // Cast the workoutId to the proper type or 'skip'
  const queryArg = workoutId && workoutId !== '' ? { workoutId: workoutId as Id<'fitness_workouts'> } : 'skip';

  const workout = useCachedQuery(
     api["health/workouts"].getWorkoutDetail,
    queryArg,
  );

   const updateUserMeta = useConvexMutation(api["health/workouts"].updateWorkoutUserMetadata);
  const deleteWorkout = useConvexMutation(api["health/workouts"].deleteWorkout);

  useEffect(() => {
    if (workout && visible) {
      setEditingUrl(workout.userMetaUrl ?? '');
      setEditingLugar(workout.userMetaLugar ?? '');
      setIsEditing(false);
    }
  }, [workout, visible]);

  useEffect(() => {
    let isCancelled = false;

    const loadYoutubeTitle = async () => {
      const url = workout?.userMetaUrl;
      if (!url) {
        setYoutubeTitle(null);
        return;
      }

      const videoId = extractYouTubeVideoId(url);
      if (!videoId) {
        setYoutubeTitle(null);
        return;
      }

      try {
        const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
        const response = await fetch(endpoint);
        if (!response.ok) throw new Error('oembed_failed');
        const data = (await response.json()) as { title?: unknown };
        if (!isCancelled && typeof data.title === 'string' && data.title.trim().length > 0) {
          setYoutubeTitle(data.title.trim());
        }
      } catch {
        if (!isCancelled) setYoutubeTitle(null);
      }
    };

    void loadYoutubeTitle();

    return () => {
      isCancelled = true;
    };
  }, [workout?.userMetaUrl]);

  const handleOpenUrl = async (url: string) => {
    try {
      const supported = await Linking.canOpenURL(url);
      if (supported) {
        await Linking.openURL(url);
      }
    } catch {
      // no-op fallback
    }
  };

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
    <SharedEditorModal
      visible={visible}
      title={workout?.name ?? t('healthWorkouts.workout_detail')}
      subtitle={workout ? formatHeaderDate(workout.startedAt) : undefined}
      onClose={onClose}
      width={sheetWidth}
      maxHeight={maxAvailableHeight}
      horizontalPadding={horizontalPadding}
      verticalPadding={verticalPadding}
      footer={
        <Button
          label={t('common.close')}
          onPress={onClose}
          variant="edit"
        />
      }
      bodyContentContainerStyle={{ gap: 16, paddingBottom: 24 }}
    >
      {!workout ? (
        <View className="items-center justify-center min-h-40 gap-3">
          <ActivityIndicator color={colors.primary} />
          <Body color="subtext">{t('common.loading')}</Body>
        </View>
      ) : (
        <>
          {/* HealthKit Data */}
          <View className="gap-3 p-3 border border-gray-200 rounded-lg">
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
            <View className="mt-2 gap-3 p-3 border border-gray-200 rounded-lg">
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
                <View className="mt-2 gap-2 p-3 border border-gray-200 rounded-lg">
                  {workout.userMetaUrl && (
                    <View>
                      <Body color="subtext">{t('healthWorkouts.video_url')}</Body>
                      {(() => {
                        const videoId = extractYouTubeVideoId(workout.userMetaUrl);
                        if (!videoId) {
                          return (
                            <Pressable onPress={() => void handleOpenUrl(workout.userMetaUrl!)}>
                              <Body
                                style={{ color: colors.primary, textDecorationLine: 'underline' }}
                                numberOfLines={1}
                              >
                                {workout.userMetaUrl}
                              </Body>
                            </Pressable>
                          );
                        }

                        const thumbnailUrl = `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`;
                        return (
                          <Pressable
                            onPress={() => void handleOpenUrl(workout.userMetaUrl!)}
                            style={{
                              marginTop: 6,
                              borderWidth: 1,
                              borderColor: colors.border,
                              borderRadius: 10,
                              padding: 8,
                              backgroundColor: colors.card,
                            }}
                          >
                            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                              <Image
                                source={{ uri: thumbnailUrl }}
                                style={{ width: 96, height: 54, borderRadius: 8, backgroundColor: colors.background }}
                                resizeMode="cover"
                              />
                              <View style={{ flex: 1 }}>
                                <Body numberOfLines={2} style={{ fontWeight: '600' }}>
                                  {youtubeTitle ?? `YouTube • ${videoId}`}
                                </Body>
                                <Body color="subtext" numberOfLines={1}>
                                  {workout.userMetaUrl}
                                </Body>
                              </View>
                            </View>
                          </Pressable>
                        );
                      })()}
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

              <View className="mt-3 flex-row gap-2">
                <View className="flex-1">
                  <Button
                    label={t('common.edit')}
                    onPress={() => setIsEditing(true)}
                    variant="edit"
                  />
                </View>
                <View className="flex-1">
                  <Button
                    label={t('common.delete')}
                    onPress={() => void handleDelete()}
                    variant="danger"
                  />
                </View>
              </View>
            </>
          )}
        </>
      )}
    </SharedEditorModal>
  );
}
