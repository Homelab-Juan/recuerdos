/**
 * Web local model management.
 *
 * Lets the user pick a small model, download it into the browser's OPFS
 * cache (persisted across sessions by wllama's CacheManager), and see the
 * download progress. Once loaded, the assistant uses it on web instead of
 * the deterministic planner for questions the rules don't recognise.
 *
 * Web-only: the native path uses `llama.rn` and the existing model manager.
 */
import { Body, Caption, TitleM } from '@/shared/ui/components/Typography';
import { Button } from '@/shared/ui/components/Button';
import { useTheme } from '@/shared/ui/theme';
import { t } from '@/i18n';
import { Download, HardDrive, Loader2, Trash2 } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import {
  WEB_MODELS,
  downloadWebModel,
  getWebModelStatus,
  unloadWebModel,
  type WebModelStatus,
} from '@/lib/ai/v2/providers/web';

export function WebModelSection() {
  const { colors, tokens } = useTheme();
  const [status, setStatus] = useState<WebModelStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await getWebModelStatus());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') void refresh();
  }, [refresh]);

  if (Platform.OS !== 'web') return null;

  const selectedId = status?.modelId ?? null;
  const selectedModel = selectedId
    ? WEB_MODELS.find((model) => model.id === selectedId)
    : undefined;

  const handleDownload = useCallback(
    async (modelId: string) => {
      setBusy(true);
      setError(null);
      try {
        await downloadWebModel(modelId, {
          onProgress: () => {
            // Progress is reflected on the next status read; the spinner
            // covers the gap so the UI does not need to poll.
          },
        });
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  const handleUnload = useCallback(async () => {
    setBusy(true);
    try {
      await unloadWebModel();
      await refresh();
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  return (
    <View style={{ gap: 12 }} testID='ai-web-models'>
      <View className='flex-row items-center gap-2'>
        <HardDrive size={18} color={colors.primary} />
        <TitleM>{t('ai.ai_web_models.title')}</TitleM>
      </View>
      <Body color='subtext'>{t('ai.ai_web_models.subtitle')}</Body>

      {WEB_MODELS.map((model) => {
        const isSelected = model.id === selectedId;
        const isLoaded = isSelected && status?.loaded;
        const isDownloading = isSelected && status?.downloading;

        return (
          <View
            key={model.id}
            style={{
              gap: 8,
              borderWidth: isSelected ? 2 : 1,
              borderColor: isSelected ? colors.primary : colors.border,
              borderRadius: tokens.radius.md,
              padding: 12,
            }}
            testID={`ai-web-model-${model.id}`}
          >
            <View className='flex-row items-center justify-between gap-2'>
              <Body>{t(model.labelKey)}</Body>
              {isLoaded ? (
                <Caption className='text-success'>
                  {t('ai.ai_web_models.ready')}
                </Caption>
              ) : null}
            </View>
            <Caption color='subtext'>{t(model.descriptionKey)}</Caption>
            <Caption color='subtext'>
              {`~${model.sizeMb} MB · ${model.contextWindow} tokens`}
            </Caption>

            {isDownloading ? (
              <View
                className='flex-row items-center gap-2'
                accessibilityRole='progressbar'
                accessibilityLabel={t('ai.ai_web_models.downloading')}
              >
                <Loader2 size={14} color={colors.primary} />
                <Caption color='subtext'>
                  {t('ai.ai_web_models.downloading')}
                </Caption>
              </View>
            ) : null}

            <View className='flex-row gap-2'>
              {isLoaded ? (
                <Button
                  label={t('ai.ai_web_models.unload')}
                  variant='ghost'
                  onPress={() => void handleUnload()}
                  disabled={busy}
                  testID={`ai-web-model-unload-${model.id}`}
                />
              ) : (
                <Button
                  label={t('ai.ai_web_models.download')}
                  variant={isSelected ? 'primary' : 'standard'}
                  onPress={() => void handleDownload(model.id)}
                  disabled={busy}
                  testID={`ai-web-model-download-${model.id}`}
                />
              )}
            </View>
          </View>
        );
      })}

      {error ? (
        <Body className='text-danger' testID='ai-web-models-error'>
          {error}
        </Body>
      ) : null}

      <View className='flex-row items-center gap-2'>
        <Download size={14} color={colors.subtext} />
        <Caption color='subtext'>{t('ai.ai_web_models.cache_note')}</Caption>
      </View>
    </View>
  );
}
