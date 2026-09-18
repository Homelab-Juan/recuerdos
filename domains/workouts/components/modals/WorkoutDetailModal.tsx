import { t } from '@/i18n';
import { convertKJToKcal, formatDuration } from '@/shared/utils/numberUtils';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, useWindowDimensions, View } from 'react-native';
import { Body, Button, Input } from '@/shared/ui/components';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { useTheme } from '@/shared/ui/theme';
import type { WorkoutDetail } from '@/lib/types/fitness';

interface WorkoutDetailModalProps {
  visible: boolean;
  workout: WorkoutDetail | null;
  onClose: () => void;
  onSaveMetadata?: (data: { url?: string; lugar?: string }) => Promise<unknown>;
  onDelete?: () => Promise<unknown>;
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
  workout,
  onClose,
  onSaveMetadata,
  onDelete,
}: WorkoutDetailModalProps) {
  const { showConfirm } = useConfirm();
  // useTheme remainder: ActivityIndicator `color` takes a JS string.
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
    if (!workout || !onSaveMetadata) return;
    setIsSaving(true);
    try {
      await onSaveMetadata({
        url: editingUrl || undefined,
        lugar: editingLugar || undefined,
      });
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = () => {
    if (!workout) return;
    showConfirm({
      title: t('healthWorkouts.delete_workout'),
      message: t('healthWorkouts.confirm_delete'),
      confirmLabel: t('healthWorkouts.delete_workout'),
      destructive: true,
      onConfirm: async () => {
        await onDelete?.();
        onClose();
      },
    });
  };

  if (!visible) return null;

  if (!workout) {
    return (
      <Sheet
        visible={visible}
        onClose={onClose}
        mode="single"
        title={t('healthWorkouts.workout_detail')}
        footerActions={{
          action: { label: t('common.close'), onPress: onClose, variant: 'secondary' },
        }}
      >
        <View style={{ alignItems: 'center', justifyContent: 'center', minHeight: 160, gap: 12 }}>
          <ActivityIndicator color={colors.primary} />
          <Body color="subtext">{t('common.loading')}</Body>
        </View>
      </Sheet>
    );
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode={isEditing ? 'edit' : 'detail'}
      title={workout.name}
      subtitle={formatHeaderDate(workout.startedAt)}
      footerActions={
        isEditing
          ? {
              cancel: {
                onPress: () => {
                  setIsEditing(false);
                  setEditingUrl(workout.userMetaUrl ?? '');
                  setEditingLugar(workout.userMetaLugar ?? '');
                },
              },
              save: {
                onPress: () => void handleSave(),
                label: t('common.save'),
                disabled: isSaving,
              },
            }
          : {
              actions: [
                { label: t('common.edit'), onPress: () => setIsEditing(true), variant: 'primary' },
                { label: t('common.delete'), onPress: () => void handleDelete(), variant: 'secondary' },
              ],
            }
      }
    >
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
            <>
              <SheetSection label={t('common.edit')}>
                <Input
                  label={t('healthWorkouts.video_url')}
                  placeholder={t('healthWorkouts.video_url')}
                  value={editingUrl}
                  onChangeText={setEditingUrl}
                  editable={!isSaving}
                />
                <Input
                  label={t('healthWorkouts.location')}
                  placeholder={t('healthWorkouts.location')}
                  value={editingLugar}
                  onChangeText={setEditingLugar}
                  editable={!isSaving}
                />
              </SheetSection>
            </>
          ) : (
            <>
              {(workout.userMetaUrl || workout.userMetaLugar) ? (
                <SheetSection>
                  {workout.userMetaUrl ? (
                    <View>
                      <Body color="subtext">{t('healthWorkouts.video_url')}</Body>
                      {(() => {
                        const videoId = extractYouTubeVideoId(workout.userMetaUrl);
                        if (!videoId) {
                          return (
                            <Pressable
                              onPress={() => void handleOpenUrl(workout.userMetaUrl!)}
                              accessibilityRole="button"
                            >
                              <Body
                                className="text-primary"
                                style={{ textDecorationLine: 'underline' }}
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
                              accessibilityRole="button"
                              className="border-border bg-card"
                              style={{
                                marginTop: 6,
                                borderWidth: 1,
                                borderRadius: 10,
                                padding: 8,
                              }}
                            >
                              <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                                <Image
                                  source={{ uri: thumbnailUrl }}
                                  className="bg-background"
                                  style={{ width: 96, height: 54, borderRadius: 8 }}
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
                  ) : null}
                  {workout.userMetaLugar ? (
                    <View>
                      <Body color="subtext">{t('healthWorkouts.location')}</Body>
                      <Body>{workout.userMetaLugar}</Body>
                    </View>
                  ) : null}
                </SheetSection>
              ) : null}
            </>
          )}
        </>
    </Sheet>
  );
}
