/**
 * The add/edit form for an external endpoint.
 *
 * Inline rather than in a sheet: the list it edits is right there, and a dialog
 * would hide the endpoint being changed behind a focus trap for the length of five
 * text fields.
 *
 * Two rules the form never bends. **The key is write-only** — the field starts
 * empty on edit, says so, and an empty field means "keep the stored key", so the
 * secret is never read back into the tree; clearing it is its own button, because
 * "I left it blank" and "delete my key" are not the same request. And **errors land
 * on the field**, in the field's own language, from `validateEndpointDraft` —
 * a store rejection is reserved for the one case the field checks cannot cover.
 */
import { Input } from '@/shared/ui/components/Input';
import { Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { t } from '@/i18n';
import { Check, Cloud, Pencil, Plus, X } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';

import type { CloudFormat } from '@/lib/ai/v2/providers/cloud';

import {
  EMPTY_ENDPOINT_DRAFT,
  firstErrorField,
  validateEndpointDraft,
  type EndpointDraft,
  type EndpointFieldErrors,
} from './endpointValidation';

const MIN_TOUCH = 44;

const FORMATS: readonly { format: CloudFormat; labelKey: string }[] = [
  { format: 'openai', labelKey: 'ai_settings.format_openai' },
  { format: 'gemini', labelKey: 'ai_settings.format_gemini' },
];

type EndpointFormProps = {
  /** Endpoint id when editing; `null` when adding. */
  endpointId: string | null;
  /** True when a stored key exists. Never carries the key itself. */
  hasApiKey: boolean;
  /** Pre-filled draft; editing supplies the endpoint minus its key. */
  initial?: Partial<EndpointDraft>;
  onSubmit: (value: ReturnType<typeof validateEndpointDraft>) => void;
  onCancel: () => void;
  onClearApiKey?: () => void;
  clearingKey?: boolean;
};

function FormAction({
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

export function EndpointForm({
  endpointId,
  hasApiKey,
  initial,
  onSubmit,
  onCancel,
  onClearApiKey,
  clearingKey = false,
}: EndpointFormProps) {
  const { colors } = useTheme();
  const editing = endpointId !== null;
  const [draft, setDraft] = React.useState<EndpointDraft>({ ...EMPTY_ENDPOINT_DRAFT, ...initial });
  const [errors, setErrors] = React.useState<EndpointFieldErrors>({});
  const [formError, setFormError] = React.useState<string | null>(null);

  const set = (patch: Partial<EndpointDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const submit = () => {
    const result = validateEndpointDraft(draft);
    if (!result.ok) {
      setErrors(result.errors);
      setFormError(firstErrorField(result.errors) ? null : t('ai_settings.err_unexpected'));
      return;
    }
    setErrors({});
    onSubmit(result);
  };

  const errorText = (field: keyof EndpointFieldErrors) => {
    const key = errors[field];
    return key ? t(key) : undefined;
  };

  return (
    <View
      style={{ gap: 12 }}
      testID={editing ? `ai-endpoint-form-${endpointId}` : 'ai-endpoint-form-new'}
    >
      <View className="flex-row items-center gap-2">
        {editing ? <Pencil size={16} color={colors.subtext} /> : <Plus size={16} color={colors.subtext} />}
        <TitleM>{editing ? t('ai_settings.endpoints_edit') : t('ai_settings.endpoints_add')}</TitleM>
      </View>

      <Input
        label={t('ai_settings.field_label')}
        hint={t('ai_settings.field_label_hint')}
        error={errorText('label')}
        value={draft.label}
        onChangeText={(label) => set({ label })}
        autoCapitalize="sentences"
        testID="ai-endpoint-field-label"
      />

      <View style={{ gap: 6 }}>
        <Caption color="subtext">{t('ai_settings.field_format')}</Caption>
        <View
          style={{ flexDirection: 'row', gap: 8 }}
          accessibilityRole="radiogroup"
          accessibilityLabel={t('ai_settings.field_format')}
          testID="ai-endpoint-format-group"
        >
          {FORMATS.map((option) => {
            const selected = draft.format === option.format;
            return (
              <Pressable
                key={option.format}
                onPress={() => set({ format: option.format })}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                {...({ 'aria-checked': selected } as const)}
                accessibilityLabel={t(option.labelKey)}
                testID={`ai-endpoint-format-${option.format}`}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  minHeight: MIN_TOUCH,
                  paddingHorizontal: 12,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: selected ? colors.primary : colors.border,
                  backgroundColor: selected ? colors.primarySoft : 'transparent',
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                {selected ? <Check size={14} color={colors.primary} /> : null}
                <Caption color={selected ? 'primary' : 'subtext'}>{t(option.labelKey)}</Caption>
              </Pressable>
            );
          })}
        </View>
      </View>

      <Input
        label={t('ai_settings.field_base_url')}
        hint={t('ai_settings.field_base_url_hint')}
        error={errorText('baseUrl')}
        value={draft.baseUrl}
        onChangeText={(baseUrl) => set({ baseUrl })}
        placeholder={t('ai_settings.field_base_url_placeholder')}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        testID="ai-endpoint-field-base-url"
      />

      <Input
        label={t('ai_settings.field_model')}
        hint={t('ai_settings.field_model_hint')}
        error={errorText('model')}
        value={draft.model}
        onChangeText={(model) => set({ model })}
        placeholder={t('ai_settings.field_model_placeholder')}
        autoCapitalize="none"
        autoCorrect={false}
        testID="ai-endpoint-field-model"
      />

      <Input
        label={t('ai_settings.field_api_key')}
        hint={
          hasApiKey
            ? t('ai_settings.field_api_key_kept')
            : t('ai_settings.field_api_key_optional')
        }
        error={errorText('apiKey')}
        value={draft.apiKey}
        onChangeText={(apiKey) => set({ apiKey })}
        placeholder={hasApiKey ? '••••••••' : t('ai_settings.field_api_key_placeholder')}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        testID="ai-endpoint-field-api-key"
      />

      {hasApiKey && onClearApiKey ? (
        <View style={{ alignSelf: 'flex-start', marginTop: -8 }}>
          <FormAction
            icon={<X size={15} color={colors.danger} />}
            label={t('ai_settings.endpoints_key_clear')}
            tone="danger"
            disabled={clearingKey}
            onPress={onClearApiKey}
            testID="ai-endpoint-clear-key"
          />
        </View>
      ) : null}

      <Input
        label={t('ai_settings.field_context')}
        hint={t('ai_settings.field_context_hint')}
        error={errorText('contextWindowTokens')}
        value={draft.contextWindowTokens}
        onChangeText={(contextWindowTokens) => set({ contextWindowTokens })}
        placeholder={t('ai_settings.field_context_placeholder')}
        keyboardType="number-pad"
        testID="ai-endpoint-field-context"
      />

      {formError ? (
        <View
          accessibilityRole="alert"
          testID="ai-endpoint-form-error"
          style={{
            borderLeftWidth: 3,
            borderLeftColor: colors.danger,
            backgroundColor: colors.dangerSoft,
            borderRadius: 8,
            padding: 10,
          }}
        >
          <Caption color="danger">{formError}</Caption>
        </View>
      ) : null}

      <View className="flex-row items-center gap-2" style={{ gap: 4 }}>
        <FormAction
          icon={<Cloud size={15} color={colors.primary} />}
          label={t('ai_settings.endpoints_save')}
          tone="primary"
          onPress={submit}
          testID="ai-endpoint-save"
        />
        <FormAction
          icon={<X size={15} color={colors.subtext} />}
          label={t('common.cancel')}
          onPress={onCancel}
          testID="ai-endpoint-cancel"
        />
        <View style={{ flex: 1 }} />
        <Micro color="subtext">{t('ai_settings.endpoints_stored_locally')}</Micro>
      </View>
    </View>
  );
}
