import { t } from '@/i18n';
import { Body, Button, Caption, Micro, ThemedCard } from '@/shared/ui/components';
import { WebModelSection } from '@/domains/ai/settings/WebModelSection';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { AppState, Platform, Pressable, TextInput, View, Linking } from 'react-native';
import {
  MODEL_CATALOG,
  deleteModel,
  downloadModel,
  getActiveDownloadMeta,
  getDefaultManifest,
  getDiskUsage,
  getInstalledModels,
  pauseActiveDownload,
  setDefaultModel,
  clearActiveDownloadMeta,
} from '@/lib/ai';
import { getGeminiApiKey, setGeminiApiKey, clearGeminiApiKey } from '@/lib/ai/apiKeyStore';
import type { ModelManifest, ActiveDownloadMeta } from '@/lib/ai';

function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(0)} MB`;
  return `${(bytes / 1000).toFixed(0)} KB`;
}

export function ModelManagementSection() {
  if (Platform.OS === 'web') return <WebModelSection />;

  const { colors, tokens } = useTheme();
  const { showConfirm } = useConfirm();
  const [installed, setInstalled] = React.useState(getInstalledModels());
  const [defaultId, setDefaultId] = React.useState(getDefaultManifest().id);
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  const [progress, setProgress] = React.useState<number | null>(null);
  const [hasApiKey, setHasApiKey] = React.useState(false);
  const [apiKeyInput, setApiKeyInput] = React.useState('');
  const [isSavingKey, setIsSavingKey] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const downloadingManifestRef = React.useRef<ModelManifest | null>(null);

  const refresh = React.useCallback(() => {
    setInstalled(getInstalledModels());
    setDefaultId(getDefaultManifest().id);
  }, []);

  // ── Load API key status on mount ───────────────────────────────────────

  React.useEffect(() => {
    getGeminiApiKey().then((key) => {
      setHasApiKey(!!key);
    });
  }, []);

  const cloudManifests = MODEL_CATALOG.filter(
    (m) => m.driverId === 'gemini-api',
  );
  const localManifests = MODEL_CATALOG.filter(
    (m) => m.driverId !== 'gemini-api',
  );
  const installedIds = new Set(installed.map((m) => m.manifestId));

  // ── Restore active download on mount / focus ──────────────────────────

  const doResume = React.useCallback(
    async (meta: ActiveDownloadMeta) => {
      const manifest = localManifests.find((m) => m.id === meta.manifestId);
      if (!manifest) {
        clearActiveDownloadMeta();
        return;
      }
      const ac = new AbortController();
      abortRef.current = ac;
      downloadingManifestRef.current = manifest;
      setDownloadingId(manifest.id);
      setProgress(meta.bytesDownloaded > 0 && meta.totalManifestBytes > 0
        ? Math.round((meta.bytesDownloaded / meta.totalManifestBytes) * 100)
        : 0);

      try {
        await downloadModel(manifest, ({ percent }) => setProgress(percent), ac.signal, meta);
        refresh();
      } catch {
        if (!ac.signal.aborted) {
          setProgress(null);
          setDownloadingId(null);
        }
      } finally {
        if (!ac.signal.aborted) {
          setDownloadingId(null);
          setProgress(null);
          abortRef.current = null;
          downloadingManifestRef.current = null;
        }
      }
    },
    [refresh, localManifests],
  );

  React.useEffect(() => {
    const meta = getActiveDownloadMeta();
    if (meta && !installedIds.has(meta.manifestId) && !downloadingManifestRef.current) {
      doResume(meta);
    }
  }, [doResume, installedIds]);

  // ── Auto-pause on unmount (screen change) ─────────────────────────────

  React.useEffect(() => {
    return () => {
      pauseActiveDownload();
    };
  }, []);

  // ── Handle app background / foreground ────────────────────────────────

  React.useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        pauseActiveDownload();
      } else if (state === 'active') {
        const meta = getActiveDownloadMeta();
        if (meta && !downloadingManifestRef.current) {
          doResume(meta);
        }
      }
    });
    return () => sub.remove();
  }, [doResume]);

  // ── Start / cancel download ────────────────────────────────────────────

  const handleDownload = React.useCallback(
    async (manifest: ModelManifest) => {
      setDownloadingId(manifest.id);
      setProgress(0);
      const ac = new AbortController();
      abortRef.current = ac;
      downloadingManifestRef.current = manifest;
      try {
        await downloadModel(manifest, ({ percent }) => setProgress(percent), ac.signal);
        refresh();
      } catch {
        if (!ac.signal.aborted) {
          setProgress(null);
        }
      } finally {
        if (!ac.signal.aborted) {
          setDownloadingId(null);
          setProgress(null);
          abortRef.current = null;
          downloadingManifestRef.current = null;
        }
      }
    },
    [refresh],
  );

  const handleCancel = React.useCallback(() => {
    abortRef.current?.abort();
    clearActiveDownloadMeta();
    setDownloadingId(null);
    setProgress(null);
    abortRef.current = null;
    downloadingManifestRef.current = null;
  }, []);

  const handleDelete = React.useCallback(
    async (manifestId: string) => {
      await deleteModel(manifestId);
      refresh();
    },
    [refresh],
  );

  // ── API key handlers ────────────────────────────────────────────────────

  const handleSaveApiKey = React.useCallback(async () => {
    if (!apiKeyInput.trim()) return;
    setIsSavingKey(true);
    try {
      await setGeminiApiKey(apiKeyInput.trim());
      setHasApiKey(true);
      setApiKeyInput('');
    } finally {
      setIsSavingKey(false);
    }
  }, [apiKeyInput]);

  const handleClearApiKey = React.useCallback(async () => {
    await clearGeminiApiKey();
    setHasApiKey(false);
  }, []);

  // ── Render ──────────────────────────────────────────────────────────────

  return (
    <Stack space={12}>
      <Micro color="subtext">{t('settings.ai_model_title')}</Micro>

      {MODEL_CATALOG.length === 0 && (
        <ThemedCard>
          <Body>{t('settings.ai_model_no_models')}</Body>
        </ThemedCard>
      )}

      {/* ── Cloud models ──────────────────────────────────────────────────── */}
      {cloudManifests.length > 0 && (
        <>
          <Micro color="subtext">{t('settings.ai_model_cloud_title')}</Micro>
          <ThemedCard>
            <Stack space={8}>
              <Body>{t('settings.ai_model_api_key')}</Body>
              <TextInput
                style={{
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: tokens.radius.sm,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  color: colors.text,
                  fontSize: 14,
                }}
                placeholder={t('settings.ai_model_api_key_placeholder')}
                placeholderTextColor={colors.subtext}
                value={apiKeyInput}
                onChangeText={setApiKeyInput}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
              />
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Button
                    label={
                      isSavingKey
                        ? `${t('settings.ai_model_api_key_save')}…`
                        : t('settings.ai_model_api_key_save')
                    }
                    variant="edit"
                    fullWidth={false}
                    onPress={() => void handleSaveApiKey()}
                    disabled={isSavingKey || !apiKeyInput.trim()}
                  />
                  {hasApiKey && (
                    <Button
                      label={t('settings.ai_model_api_key_clear')}
                      variant="secondary"
                      fullWidth={false}
                      onPress={() => void handleClearApiKey()}
                    />
                  )}
                </View>
                <Caption color="subtext">
                  {hasApiKey
                    ? t('settings.ai_model_api_key_configured')
                    : t('settings.ai_model_api_key_missing')}
                </Caption>
              </View>
              <Caption
                color="subtext"
                style={{ textDecorationLine: 'underline' }}
                onPress={() =>
                  Linking.openURL('https://aistudio.google.com/apikey')
                }
              >
                {t('settings.ai_model_api_key_get')}
              </Caption>
            </Stack>
          </ThemedCard>
          {cloudManifests.map((manifest) => {
            const isDefault = manifest.id === defaultId;
            return (
              <Pressable
                key={manifest.id}
                onPress={() => {
                  setDefaultModel(manifest.id);
                  setDefaultId(manifest.id);
                }}
              >
                <ThemedCard>
                  <Stack space={4}>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Body>{manifest.displayName}</Body>
                        {isDefault && (
                          <View
                            style={{
                              backgroundColor: colors.primary,
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: tokens.radius.sm,
                            }}
                          >
                            <Caption
                              color="text"
                              style={{ color: colors.card }}
                            >
                              {t('settings.ai_model_default')}
                            </Caption>
                          </View>
                        )}
                      </View>
                    </View>
                    <Caption color="subtext">{manifest.description}</Caption>
                  </Stack>
                </ThemedCard>
              </Pressable>
            );
          })}
        </>
      )}

      {/* ── Installed local models ────────────────────────────────────────── */}
      {installed.length > 0 && (
        <>
          <Micro color="subtext">{t('settings.ai_model_installed')}</Micro>
          {installed.map((model) => {
            const manifest = localManifests.find(
              (m) => m.id === model.manifestId,
            );
            if (!manifest) return null;
            const isDefault = model.manifestId === defaultId;
            const size = getDiskUsage(model.manifestId);
            return (
              <Pressable
                key={model.manifestId}
                onPress={() => {
                  setDefaultModel(model.manifestId);
                  setDefaultId(model.manifestId);
                }}
              >
                <ThemedCard>
                  <Stack space={8}>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Body>{manifest.displayName}</Body>
                        {isDefault && (
                          <View
                            style={{
                              backgroundColor: colors.primary,
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: tokens.radius.sm,
                            }}
                          >
                            <Caption
                              color="text"
                              style={{ color: colors.card }}
                            >
                              {t('settings.ai_model_default')}
                            </Caption>
                          </View>
                        )}
                      </View>
                      <Button
                        label={t('settings.ai_model_delete')}
                        variant="danger"
                        fullWidth={false}
                        onPress={() => {
                          showConfirm({
                            title: t('settings.ai_model_delete_title'),
                            message: t('settings.ai_model_delete_message'),
                            destructive: true,
                            onConfirm: () => void handleDelete(model.manifestId),
                          });
                        }}
                      />
                    </View>
                    <Caption color="subtext">
                      {t('settings.ai_model_version')}: {model.version} —{' '}
                      {t('settings.ai_model_size')}: {formatBytes(size)}
                    </Caption>
                  </Stack>
                </ThemedCard>
              </Pressable>
            );
          })}
        </>
      )}

      {/* ── Available local models ────────────────────────────────────────── */}
      {localManifests.filter((m) => !installedIds.has(m.id)).length > 0 && (
        <>
          <Micro color="subtext">{t('settings.ai_model_available')}</Micro>
          {localManifests.filter((m) => !installedIds.has(m.id)).map(
            (manifest) => {
              const isDownloading = downloadingId === manifest.id;
              return (
                <ThemedCard key={manifest.id}>
                  <Stack space={8}>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Body>{manifest.displayName}</Body>
                        <Caption color="subtext">{manifest.description}</Caption>
                      </View>
                      {isDownloading ? (
                        <Button
                          label={t('settings.ai_model_cancel')}
                          variant="secondary"
                          fullWidth={false}
                          onPress={handleCancel}
                        />
                      ) : (
                        <Button
                          label={t('settings.ai_model_download')}
                          variant="edit"
                          fullWidth={false}
                          onPress={() => void handleDownload(manifest)}
                        />
                      )}
                    </View>
                    <Caption color="subtext">
                      {t('settings.ai_model_size')}:{' '}
                      {formatBytes(
                        manifest.files.reduce((s, f) => s + f.sizeBytes, 0),
                      )}
                    </Caption>
                    {isDownloading && progress !== null && (
                      <View
                        style={{
                          height: 8,
                          backgroundColor: colors.border,
                          borderRadius: tokens.radius.sm,
                          overflow: 'hidden',
                        }}
                      >
                        <View
                          style={{
                            width: `${Math.min(progress, 100)}%`,
                            height: '100%',
                            backgroundColor: colors.primary,
                            borderRadius: tokens.radius.sm,
                          }}
                        />
                      </View>
                    )}
                    {isDownloading && progress !== null && (
                      <Caption color="subtext">
                        {t('settings.ai_model_downloading')} {Math.round(progress)}%
                      </Caption>
                    )}
                  </Stack>
                </ThemedCard>
              );
            },
          )}
        </>
      )}
    </Stack>
  );
}
