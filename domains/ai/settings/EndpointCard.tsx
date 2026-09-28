/**
 * One configured external endpoint: what it is, and whether it actually works.
 *
 * The API key never appears here. `listEndpoints` replaces it with `hasApiKey`
 * before it leaves the store, so this card receives a boolean and renders words —
 * the only place the key is read at all is the connection test, which hands the
 * full config straight to the provider and never to a view.
 *
 * The test result is the honest part. A green tick means a real request came back
 * with a usable answer; "answered but unusable", "wrong key", "wrong model" and
 * "unreachable" are four different problems and are reported as four different
 * things, because telling a user their key is wrong when their NAS is asleep
 * wastes their afternoon.
 */
import { Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { t } from '@/i18n';
import { CheckCircle2, Pencil, Play, Star, Trash2, XCircle } from 'lucide-react-native';
import React from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import type { CloudEndpointSummary } from '@/lib/ai/v2/providers/endpointStore';

import { connectionOutcomeTitleKey, type ConnectionOutcome } from './connectionTest';

const MIN_TOUCH = 44;

function Action({
  icon,
  label,
  onPress,
  tone = 'subtext',
  disabled = false,
  testID,
}: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  tone?: 'subtext' | 'primary' | 'danger';
  disabled?: boolean;
  testID: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      testID={testID}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: MIN_TOUCH,
        minWidth: MIN_TOUCH,
        paddingHorizontal: 8,
        opacity: disabled ? 0.55 : pressed ? 0.75 : 1,
      })}
    >
      {icon}
      <Caption color={tone}>{label}</Caption>
    </Pressable>
  );
}

function ConnectionResult({
  outcome,
  model,
  seconds,
}: {
  outcome: ConnectionOutcome;
  model: string;
  seconds: number;
}) {
  const { colors } = useTheme();
  const titleKey = connectionOutcomeTitleKey(outcome);

  const detail =
    outcome.status === 'ok'
      ? t('ai_settings.test_ok_detail', { model })
      : outcome.status === 'answered'
        ? outcome.message
        : outcome.status === 'timeout'
          ? t('ai_settings.test_timeout_detail', { seconds })
          : outcome.status === 'cancelled'
            ? t('ai_settings.test_cancelled_detail')
            : outcome.message;

  const good = outcome.status === 'ok';
  const tone = good ? colors.success : outcome.status === 'cancelled' ? colors.subtext : colors.danger;

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 8,
        borderLeftWidth: 3,
        borderLeftColor: tone,
        backgroundColor: good ? colors.successSoft : colors.cardAlt,
        borderRadius: 8,
        paddingVertical: 8,
        paddingHorizontal: 10,
      }}
      accessibilityRole="alert"
      accessibilityLabel={`${t(titleKey)}. ${detail}`}
      testID="ai-endpoint-test-result"
    >
      {good ? <CheckCircle2 size={15} color={tone} /> : <XCircle size={15} color={tone} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Micro color={good ? 'success' : 'danger'}>{t(titleKey)}</Micro>
        <Caption color="subtext">{detail}</Caption>
      </View>
    </View>
  );
}

type EndpointCardProps = {
  endpoint: CloudEndpointSummary;
  /** True when this endpoint is the one that will answer questions. */
  isActiveEngine: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onMakeDefault: () => void;
  onTest: (signal: AbortSignal) => void;
  onAbort: () => void;
  testing: boolean;
  outcome: ConnectionOutcome | null;
  timeoutSeconds: number;
};

export function EndpointCard({
  endpoint,
  isActiveEngine,
  onEdit,
  onRemove,
  onMakeDefault,
  onTest,
  onAbort,
  testing,
  outcome,
  timeoutSeconds,
}: EndpointCardProps) {
  const { colors } = useTheme();
  const abortRef = React.useRef<AbortController | null>(null);

  const start = () => {
    const controller = new AbortController();
    abortRef.current = controller;
    onTest(controller.signal);
  };

  const abort = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    onAbort();
  };

  React.useEffect(() => () => abortRef.current?.abort(), []);

  return (
    <View
      style={{
        gap: 8,
        borderWidth: 1,
        borderColor: isActiveEngine ? colors.primary : colors.border,
        borderRadius: 16,
        backgroundColor: colors.card,
        padding: 16,
      }}
      testID={`ai-endpoint-${endpoint.id}`}
    >
      <View className="flex-row items-center gap-2">
        <View style={{ flex: 1, gap: 2 }}>
          <View className="flex-row items-center gap-2" style={{ flexWrap: 'wrap' }}>
            <TitleM numberOfLines={2}>{endpoint.label}</TitleM>
            {isActiveEngine ? (
              <View
                style={{
                  backgroundColor: colors.primary,
                  borderRadius: 999,
                  paddingHorizontal: 8,
                  paddingVertical: 1,
                }}
              >
                <Micro style={{ color: colors.onPrimary }}>{t('ai_settings.endpoints_active')}</Micro>
              </View>
            ) : null}
            {endpoint.isDefault ? (
              <Caption color="subtext">{t('ai_settings.endpoints_default')}</Caption>
            ) : null}
          </View>
          <Caption color="subtext" selectable testID={`ai-endpoint-url-${endpoint.id}`}>
            {endpoint.baseUrl}
          </Caption>
        </View>
      </View>

      <View className="flex-row items-center gap-3" style={{ flexWrap: 'wrap' }}>
        {/* `Caption`, not `Micro`: `Micro` uppercases, and a model name is a
            case-sensitive identifier the user may have to type elsewhere. */}
        <Caption color="subtext" selectable testID={`ai-endpoint-model-${endpoint.id}`}>
          {`${t(`ai_settings.format_${endpoint.format}_short`)} · ${endpoint.model}`}
        </Caption>
        <Micro color={endpoint.hasApiKey ? 'success' : 'subtext'} testID={`ai-endpoint-key-${endpoint.id}`}>
          {endpoint.hasApiKey
            ? t('ai_settings.endpoints_key_set')
            : t('ai_settings.endpoints_key_missing')}
        </Micro>
      </View>

      <View className="flex-row items-center" style={{ gap: 4, flexWrap: 'wrap' }}>
        {testing ? (
          <Action
            icon={<ActivityIndicator size="small" color={colors.subtext} />}
            label={t('ai_settings.test_abort')}
            tone="danger"
            onPress={abort}
            testID={`ai-endpoint-abort-${endpoint.id}`}
          />
        ) : (
          <Action
            icon={<Play size={15} color={colors.primary} />}
            label={t('ai_settings.test_run')}
            tone="primary"
            onPress={start}
            testID={`ai-endpoint-test-${endpoint.id}`}
          />
        )}
        <Action
          icon={<Pencil size={15} color={colors.subtext} />}
          label={t('ai_settings.endpoints_edit')}
          onPress={onEdit}
          testID={`ai-endpoint-edit-${endpoint.id}`}
        />
        {!endpoint.isDefault ? (
          <Action
            icon={<Star size={15} color={colors.subtext} />}
            label={t('ai_settings.endpoints_make_default')}
            onPress={onMakeDefault}
            testID={`ai-endpoint-default-${endpoint.id}`}
          />
        ) : null}
        <Action
          icon={<Trash2 size={15} color={colors.danger} />}
          label={t('ai_settings.endpoints_remove')}
          tone="danger"
          onPress={onRemove}
          testID={`ai-endpoint-remove-${endpoint.id}`}
        />
      </View>

      {testing ? (
        <View
          style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
          accessibilityRole="progressbar"
          accessibilityLabel={t('ai_settings.test_running')}
          testID={`ai-endpoint-testing-${endpoint.id}`}
        >
          <ActivityIndicator size="small" color={colors.primary} />
          <Caption color="subtext">{t('ai_settings.test_running')}</Caption>
        </View>
      ) : null}

      {outcome ? <ConnectionResult outcome={outcome} model={endpoint.model} seconds={timeoutSeconds} /> : null}
    </View>
  );
}
