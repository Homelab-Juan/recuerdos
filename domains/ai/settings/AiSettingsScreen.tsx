/**
 * `/settings/ai` — where the assistant is configured, and where its promises are
 * kept visible.
 *
 * Three sections, in the order a user actually needs them. **Which engine
 * answers** comes first because everything else depends on it. **External
 * endpoints** comes second because that is the only part that can change where
 * data goes. **Privacy** comes last but is not optional copy: a screen that can
 * silently point your questions at a remote server has to say out loud what stays
 * here and what would not.
 *
 * The screen owns no inference logic and no formatting rules: the engine list,
 * its availability and its reasons all come from `modelRegistry`, the endpoints
 * and their keys from `endpointStore`, and the connection verdict from the same
 * cloud provider a real question would use. What lives here is the wiring, the
 * form state, and the one decision this screen makes — that a key is never read
 * back into the tree, only ever overwritten.
 */
import { Body, TitleL } from '@/shared/ui/components/Typography';
import { Screen, Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { t } from '@/i18n';
import { useRouter } from 'expo-router';
import { Plus, ShieldCheck } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import {
  addEndpoint,
  getEndpoint,
  listEndpoints,
  removeEndpoint,
  setDefaultEndpoint,
  updateEndpoint,
  type CloudEndpointSummary,
} from '@/lib/ai/v2/providers/endpointStore';

import { EngineSelector } from './EngineSelector';
import { EndpointCard } from './EndpointCard';
import { EndpointForm } from './EndpointForm';
import { PrivacyNote } from './PrivacyNote';
import { WebModelSection } from './WebModelSection';
import {
  DEFAULT_TEST_TIMEOUT_MS,
  testEndpointConnection,
  type ConnectionOutcome,
} from './connectionTest';
import {
  AUTO_ENGINE_ID,
  getActiveEngine,
  getSelectedEngineId,
  listEngines,
  resetActiveEngine,
  setActiveEngine,
  type EngineDescriptor,
} from './modelRegistry';

const MIN_TOUCH = 44;

/** Settings measure: full width on a phone, a readable column on a desktop. */
const MAX_MEASURE = 900;

/** The model-download manager that already exists, on the user screen. */
const MODEL_MANAGER_HREF = '/settings/user?tab=models' as const;

type PendingTest = { endpointId: string };

export function AiSettingsScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { showConfirm } = useConfirm();

  const [engines, setEngines] = useState<EngineDescriptor[] | null>(null);
  const [active, setActive] = useState<EngineDescriptor | null>(null);
  const [selectedId, setSelectedId] = useState<string>(AUTO_ENGINE_ID);
  const [endpoints, setEndpoints] = useState<CloudEndpointSummary[]>([]);

  /** `null` = closed; `'new'` = adding; an id = editing that endpoint. */
  const [formFor, setFormFor] = useState<string | 'new' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [clearingKeyFor, setClearingKeyFor] = useState<string | null>(null);

  const [pendingTest, setPendingTest] = useState<PendingTest | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, ConnectionOutcome>>(
    {},
  );

  const reload = useCallback(async () => {
    const [nextEngines, nextActive] = await Promise.all([
      listEngines(),
      getActiveEngine(),
    ]);
    setEngines(nextEngines);
    setActive(nextActive);
    setSelectedId(getSelectedEngineId());
    setEndpoints(listEndpoints());
  }, []);

  useEffect(() => {
    // One read on mount. There is nothing to subscribe to — the sources are the
    // kv store and the local-model seam, both synchronous reads behind one async
    // probe — and every mutation below re-reads explicitly, so this cannot go
    // stale. The extra render the rule warns about is the price of not rendering
    // an engine list that claims to know which models are installed before asking.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const choose = useCallback((id: string) => {
    if (!setActiveEngine(id)) return;
    setSelectedId(id);
    void getActiveEngine().then(setActive);
  }, []);

  const reset = useCallback(() => {
    resetActiveEngine();
    setSelectedId(AUTO_ENGINE_ID);
    void getActiveEngine().then(setActive);
  }, []);

  // ── Endpoint mutations ──────────────────────────────────────────────────────
  //
  // The form validates first, so these only ever see a clean draft. A throw here
  // is a store-level rejection the field checks could not cover (the 16-endpoint
  // cap, a duplicate id), and it is shown on the form rather than as a toast: a
  // message that disappears is not a fix.

  const submitNew = useCallback(
    (value: Parameters<typeof addEndpoint>[0]) => {
      try {
        addEndpoint(value);
        setFormFor(null);
        setFormError(null);
        void reload();
      } catch (error) {
        setFormError(error instanceof Error ? error.message : String(error));
      }
    },
    [reload],
  );

  const submitEdit = useCallback(
    (id: string, value: Parameters<typeof updateEndpoint>[1]) => {
      try {
        updateEndpoint(id, value);
        setFormFor(null);
        setFormError(null);
        void reload();
      } catch (error) {
        setFormError(error instanceof Error ? error.message : String(error));
      }
    },
    [reload],
  );

  const clearKey = useCallback(
    (id: string) => {
      // An explicit empty string is the store's 'remove the key'; an absent key
      // would mean 'leave it alone', which is the opposite of what was asked.
      if (!updateEndpoint(id, { apiKey: '' })) return;
      setClearingKeyFor(null);
      setOutcomes((current) => {
        const { [id]: _dropped, ...rest } = current;
        return rest;
      });
      void reload();
    },
    [reload],
  );

  const makeDefault = useCallback(
    (id: string) => {
      setDefaultEndpoint(id);
      void reload();
    },
    [reload],
  );

  const remove = useCallback(
    (endpoint: CloudEndpointSummary) => {
      showConfirm({
        title: t('ai_settings.endpoints_remove_confirm_title', {
          label: endpoint.label,
        }),
        message: t('ai_settings.endpoints_remove_confirm_message'),
        confirmLabel: t('ai_settings.endpoints_remove'),
        destructive: true,
        onConfirm: () => {
          removeEndpoint(endpoint.id);
          if (formFor === endpoint.id) setFormFor(null);
          setOutcomes((current) => {
            const { [endpoint.id]: _dropped, ...rest } = current;
            return rest;
          });
          void reload();
        },
      });
    },
    [formFor, reload, showConfirm],
  );

  // ── Connection test ─────────────────────────────────────────────────────────

  /**
   * Run identity, so a result that lands after the user moved on is dropped
   * instead of overwriting the current one. A *cancel* is not a supersede: the run
   * is still the current one, and its `cancelled` verdict is exactly what the user
   * should be told.
   */
  const runRef = React.useRef(0);

  const runTest = useCallback(
    async (endpointId: string, signal: AbortSignal, run: number) => {
      const config = getEndpoint(endpointId);
      if (!config) return;

      const outcome = await testEndpointConnection(config, { signal });
      if (run !== runRef.current) return;
      setOutcomes((current) => ({ ...current, [endpointId]: outcome }));
      setPendingTest((current) =>
        current?.endpointId === endpointId ? null : current,
      );
    },
    [],
  );

  /**
   * The abort controller belongs to the card that renders the abort button —
   * it is the thing the user presses, and the thing whose unmount has to cancel
   * the request. The screen only tracks which endpoint is in flight, and runs the
   * probe with the signal it was handed. (Handing a controller down and aborting
   * a *second* one here is how a cancel button ends up wired to nothing.)
   */
  const startTest = useCallback(
    (endpointId: string, signal: AbortSignal) => {
      runRef.current += 1;
      setPendingTest({ endpointId });
      setOutcomes((current) => {
        const { [endpointId]: _dropped, ...rest } = current;
        return rest;
      });
      void runTest(endpointId, signal, runRef.current);
    },
    [runTest],
  );

  const abortTest = useCallback(() => setPendingTest(null), []);

  const openModelManager = useCallback(() => {
    router.push(MODEL_MANAGER_HREF);
  }, [router]);

  const editingEndpoint =
    formFor && formFor !== 'new'
      ? endpoints.find((entry) => entry.id === formFor)
      : undefined;
  const timeoutSeconds = Math.round(DEFAULT_TEST_TIMEOUT_MS / 1000);

  return (
    <Screen scrollable keyboardAware>
      {/* A settings measure, like `AssistantScreen`: full width on a phone, a
          centred column on a desktop so long base URLs stay readable. */}
      <View
        style={{ width: '100%', maxWidth: MAX_MEASURE, alignSelf: 'center' }}
      >
        <Stack space={24}>
          <View style={{ gap: 4 }}>
            <TitleL accessibilityRole='header'>{t('ai_settings.title')}</TitleL>
            <Body color='subtext'>{t('ai_settings.subtitle')}</Body>
          </View>

          {/* ── Engine ───────────────────────────────────────────────────────── */}
          <View style={{ gap: 12 }} testID='ai-settings-engines'>
            <TitleL accessibilityRole='header'>
              {t('ai_settings.engine_title')}
            </TitleL>
            <Body color='subtext'>{t('ai_settings.engine_subtitle')}</Body>
            {engines ? (
              <EngineSelector
                engines={engines}
                selectedId={selectedId}
                onSelect={choose}
                onReset={reset}
              />
            ) : null}
          </View>

          {/* ── Endpoints ────────────────────────────────────────────────────── */}
          <View style={{ gap: 12 }} testID='ai-settings-endpoints'>
            <TitleL accessibilityRole='header'>
              {t('ai_settings.endpoints_title')}
            </TitleL>
            <Body color='subtext'>{t('ai_settings.endpoints_subtitle')}</Body>
            <Body color='subtext'>{t('ai_settings.test_probe_note')}</Body>

            {endpoints.length === 0 ? (
              <View
                style={{
                  gap: 4,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 12,
                  padding: 16,
                }}
                testID='ai-endpoints-empty'
              >
                <Body>{t('ai_settings.endpoints_empty_title')}</Body>
                <Body color='subtext'>
                  {t('ai_settings.endpoints_empty_body')}
                </Body>
              </View>
            ) : null}

            {endpoints.map((endpoint) =>
              formFor === endpoint.id && editingEndpoint ? (
                <View
                  key={endpoint.id}
                  style={{
                    gap: 12,
                    borderWidth: 1,
                    borderColor: colors.primary,
                    borderRadius: 16,
                    padding: 16,
                  }}
                >
                  <EndpointForm
                    endpointId={endpoint.id}
                    hasApiKey={endpoint.hasApiKey}
                    clearingKey={clearingKeyFor === endpoint.id}
                    initial={{
                      label: endpoint.label,
                      format: endpoint.format,
                      baseUrl: endpoint.baseUrl,
                      model: endpoint.model,
                      contextWindowTokens:
                        endpoint.contextWindowTokens === undefined
                          ? ''
                          : String(endpoint.contextWindowTokens),
                    }}
                    onSubmit={(result) => {
                      if (result.ok) submitEdit(endpoint.id, result.value);
                      else setFormError(null);
                    }}
                    onClearApiKey={() => {
                      setClearingKeyFor(endpoint.id);
                      clearKey(endpoint.id);
                    }}
                    onCancel={() => {
                      setFormError(null);
                      setFormFor(null);
                    }}
                  />
                  {formError ? (
                    <View
                      accessibilityRole='alert'
                      testID='ai-endpoint-form-error'
                      style={{
                        borderLeftWidth: 3,
                        borderLeftColor: colors.danger,
                        backgroundColor: colors.dangerSoft,
                        borderRadius: 8,
                        padding: 10,
                      }}
                    >
                      <Body color='danger'>{formError}</Body>
                    </View>
                  ) : null}
                </View>
              ) : (
                <EndpointCard
                  key={endpoint.id}
                  endpoint={endpoint}
                  isActiveEngine={active?.id === `cloud:${endpoint.id}`}
                  testing={pendingTest?.endpointId === endpoint.id}
                  outcome={outcomes[endpoint.id] ?? null}
                  timeoutSeconds={timeoutSeconds}
                  onTest={(signal) => startTest(endpoint.id, signal)}
                  onAbort={abortTest}
                  onEdit={() => {
                    setFormError(null);
                    setFormFor(endpoint.id);
                  }}
                  onRemove={() => remove(endpoint)}
                  onMakeDefault={() => makeDefault(endpoint.id)}
                />
              ),
            )}

            {formFor === 'new' ? (
              <View
                style={{
                  gap: 12,
                  borderWidth: 1,
                  borderColor: colors.primary,
                  borderRadius: 16,
                  padding: 16,
                }}
              >
                <EndpointForm
                  endpointId={null}
                  hasApiKey={false}
                  initial={{ format: 'openai' }}
                  onSubmit={(result) => {
                    if (result.ok) submitNew(result.value);
                    else setFormError(null);
                  }}
                  onCancel={() => {
                    setFormError(null);
                    setFormFor(null);
                  }}
                />
                {formError ? (
                  <View
                    accessibilityRole='alert'
                    testID='ai-endpoint-form-error'
                    style={{
                      borderLeftWidth: 3,
                      borderLeftColor: colors.danger,
                      backgroundColor: colors.dangerSoft,
                      borderRadius: 8,
                      padding: 10,
                    }}
                  >
                    <Body color='danger'>{formError}</Body>
                  </View>
                ) : null}
              </View>
            ) : (
              <Pressable
                onPress={() => {
                  setFormError(null);
                  setFormFor('new');
                }}
                accessibilityRole='button'
                accessibilityLabel={t('ai_settings.endpoints_add')}
                testID='ai-endpoints-add'
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  minHeight: MIN_TOUCH,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: colors.primary,
                  backgroundColor: colors.primarySoft,
                  paddingHorizontal: 16,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Plus size={16} color={colors.primary} />
                <Body color='primary'>{t('ai_settings.endpoints_add')}</Body>
              </Pressable>
            )}
          </View>

          {/* ── Web local model ─────────────────────────────────────────────── */}
          <WebModelSection />

          {/* ── Privacy ──────────────────────────────────────────────────────── */}
          <View style={{ gap: 12 }} testID='ai-settings-privacy'>
            <View className='flex-row items-center gap-2'>
              <ShieldCheck size={18} color={colors.primary} />
              <TitleL accessibilityRole='header'>
                {t('ai_settings.privacy_title')}
              </TitleL>
            </View>
            <PrivacyNote
              active={active}
              onOpenModelManager={openModelManager}
            />
          </View>
        </Stack>
      </View>
    </Screen>
  );
}
