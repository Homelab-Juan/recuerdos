/**
 * The assistant screen.
 *
 * A conversation plus the views it produced. The screen owns no query or
 * generation logic — it renders `ChatTurn`s and forwards intents to the hook,
 * which is what keeps the a11y and test gates meaningful.
 *
 * Layout follows the app's responsive conventions: a single centred measure on
 * desktop so generated views stay readable, full-bleed on a phone. Charts and
 * tables are the content, so the measure is wider than a prose screen.
 */
import { Badge } from '@/shared/ui/components/Badge';
import { Body, Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { Card } from '@/shared/ui/components/Card';
import { Input } from '@/shared/ui/components/Input';
import { useTheme } from '@/shared/ui/theme';
import { useResponsiveLayout } from '@/shared/hooks/useResponsiveLayout';
import { t } from '@/i18n';
import { ViewSpecRenderer } from '@/lib/ai/v2/blocks/registry';
import { listSupportedIntents } from '@/lib/ai/v2/planner/deterministic';
import { Sparkles, SendHorizontal, Eraser } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';

import { useAssistant } from '../hooks/useAssistant';

const SUGGESTIONS = listSupportedIntents().slice(0, 8);

/** Desktop reads badly at full width; generated views get their own measure. */
const MAX_MEASURE = 860;

export function AssistantScreen() {
  const { colors, tokens } = useTheme();
  const { singleColumn } = useResponsiveLayout();
  const [draft, setDraft] = useState('');
  const [refineFor, setRefineFor] = useState<string | null>(null);

  const { conversation, ask, refine, busy, reset } = useAssistant();

  const measure = singleColumn ? '100%' : MAX_MEASURE;

  const submit = useCallback(
    (text: string) => {
      const question = text.trim();
      if (!question || busy) return;

      if (refineFor) {
        refine(refineFor, question);
        setRefineFor(null);
      } else {
        void ask(question);
      }
      setDraft('');
    },
    [ask, busy, refine, refineFor],
  );

  const lastViewId = useMemo(
    () => [...conversation.turns].reverse().find((turn) => turn.spec)?.id ?? null,
    [conversation.turns],
  );

  const canSend = draft.trim().length > 0 && !busy;

  return (
    <KeyboardAvoidingView
      className="flex-1"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      testID="ai-screen"
    >
      <View style={{ flex: 1, width: '100%', maxWidth: MAX_MEASURE, alignSelf: 'center' }}>
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 8,
            paddingBottom: 16,
            gap: 16,
            alignItems: 'stretch',
          }}
          keyboardShouldPersistTaps="handled"
          testID="ai-transcript"
        >
          {conversation.turns.length === 0 ? (
            <View className="gap-5 pt-2">
              <View className="gap-2">
                <View className="flex-row items-center gap-2">
                  <Sparkles size={20} color={colors.primary} />
                  <TitleM>{t('ai.empty_title')}</TitleM>
                </View>
                <Body className="text-subtext">{t('ai.empty_body')}</Body>
              </View>

              <View className="gap-2">
                <Micro className="text-subtext">{t('ai.try')}</Micro>
                <View className="flex-row flex-wrap" style={{ gap: tokens.radius.sm }}>
                  {SUGGESTIONS.map((suggestion) => (
                    <Pressable
                      key={suggestion.kind}
                      onPress={() => submit(suggestion.example)}
                      accessibilityRole="button"
                      accessibilityLabel={suggestion.example}
                      testID={`ai-suggestion-${suggestion.kind}`}
                      style={({ pressed }) => ({
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: pressed ? colors.cardAlt : colors.card,
                        paddingVertical: 8,
                        paddingHorizontal: 14,
                      })}
                    >
                      <Caption>{suggestion.example}</Caption>
                    </Pressable>
                  ))}
                </View>
              </View>
            </View>
          ) : null}

          {conversation.turns.map((turn) => (
            <View key={turn.id} className="gap-3" testID={`ai-turn-${turn.id}`}>
              {/* User message, right-aligned, in the accent surface. */}
              <View className="flex-row justify-end">
                <View
                  style={{
                    backgroundColor: colors.primarySoft,
                    borderRadius: tokens.radius.lg,
                    borderBottomRightRadius: 6,
                    paddingVertical: 10,
                    paddingHorizontal: 14,
                    maxWidth: '85%',
                  }}
                >
                  <Body>{turn.question}</Body>
                </View>
              </View>

              <View className="gap-3">
                {turn.status !== 'idle' && turn.status !== 'error' ? (
                  <View
                    className="flex-row items-center gap-2"
                    accessibilityRole="progressbar"
                    accessibilityLabel={t('ai.thinking')}
                    testID={`ai-pending-${turn.id}`}
                  >
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Caption className="text-subtext">{t('ai.thinking')}</Caption>
                  </View>
                ) : null}

                {turn.status === 'error' && turn.error ? (
                  <View
                    accessibilityRole="alert"
                    testID={`ai-error-${turn.id}`}
                    style={{
                      borderLeftWidth: 3,
                      borderLeftColor: colors.danger,
                      backgroundColor: colors.dangerSoft,
                      borderRadius: tokens.radius.md,
                      padding: 12,
                    }}
                  >
                    <Body>{turn.error}</Body>
                  </View>
                ) : null}

                {turn.answer ? (
                  <Body testID={`ai-answer-${turn.id}`}>{turn.answer}</Body>
                ) : null}

                {turn.spec ? (
                  <View testID={`ai-view-${turn.id}`}>
                    <ViewSpecRenderer spec={turn.spec} />
                  </View>
                ) : null}

                {turn.spec ? (
                  <View className="flex-row flex-wrap items-center gap-2">
                    <Badge
                      label={turn.source === 'rules' ? t('ai.source_rules') : turn.source === 'refined' ? t('ai.source_refined') : t('ai.source_model')}
                      tone={turn.source === 'rules' ? 'neutral' : 'accent'}
                    />
                    {turn.durationMs !== undefined ? (
                      <Micro className="text-subtext">{`${turn.durationMs} ms`}</Micro>
                    ) : null}
                    {turn.id === lastViewId ? (
                      <Pressable
                        onPress={() => setRefineFor(turn.id)}
                        accessibilityRole="button"
                        accessibilityLabel={t('ai.refine')}
                        testID={`ai-refine-${turn.id}`}
                        style={({ pressed }) => ({
                          borderRadius: 999,
                          paddingVertical: 4,
                          paddingHorizontal: 10,
                          backgroundColor: pressed ? colors.accentSoft : 'transparent',
                        })}
                      >
                        <Caption className="text-primary">{t('ai.refine')}</Caption>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}

                {turn.refinements.length > 0 ? (
                  <Micro className="text-subtext" testID={`ai-refinements-${turn.id}`}>
                    {turn.refinements.join(' · ')}
                  </Micro>
                ) : null}
              </View>
            </View>
          ))}
        </ScrollView>

        {/* Composer. Sticky so the input is reachable while a view is long. */}
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: colors.border,
            backgroundColor: colors.background,
            paddingHorizontal: 12,
            paddingTop: 8,
            paddingBottom: 10,
          }}
        >
          {refineFor ? (
            <View className="flex-row items-center justify-between gap-2 pb-1.5">
              <Caption className="text-subtext" testID="ai-refining-hint">
                {t('ai.refining')}
              </Caption>
              <Pressable
                onPress={() => setRefineFor(null)}
                accessibilityRole="button"
                accessibilityLabel={t('ai.cancel_refine')}
                testID="ai-cancel-refine"
              >
                <Caption className="text-subtext">{t('ai.cancel_refine')}</Caption>
              </Pressable>
            </View>
          ) : null}

          <View className="flex-row items-end gap-2">
            <View style={{ flex: 1 }}>
              <Input
                value={draft}
                onChangeText={setDraft}
                placeholder={refineFor ? t('ai.refine_placeholder') : t('ai.input_placeholder')}
                accessibilityLabel={refineFor ? t('ai.refine_placeholder') : t('ai.input_placeholder')}
                returnKeyType="send"
                blurOnSubmit={false}
                onSubmitEditing={() => submit(draft)}
                testID="ai-input"
              />
            </View>

            <Pressable
              onPress={() => submit(draft)}
              disabled={!canSend}
              accessibilityRole="button"
              accessibilityLabel={t('ai.send')}
              accessibilityState={{ disabled: !canSend }}
              testID="ai-send"
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: canSend ? colors.primary : colors.cardAlt,
                opacity: canSend ? 1 : 0.6,
              }}
            >
              <SendHorizontal size={20} color={canSend ? colors.onPrimary : colors.subtext} />
            </Pressable>

            {conversation.turns.length > 0 ? (
              <Pressable
                onPress={reset}
                accessibilityRole="button"
                accessibilityLabel={t('ai.clear')}
                testID="ai-clear"
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                }}
              >
                <Eraser size={18} color={colors.subtext} />
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
