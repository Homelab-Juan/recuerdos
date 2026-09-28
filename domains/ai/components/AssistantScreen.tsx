/**
 * The assistant screen.
 *
 * A conversation plus the views it produced. The screen owns no query or
 * generation logic — it renders `ChatTurn`s and forwards intents to the hook,
 * which is what keeps the a11y and test gates meaningful.
 *
 * A turn is one of three visibly different things, and treating them the same is
 * what makes an assistant screen hard to read: a **coach reply** is prose in a
 * tinted panel, a **data answer** is a sentence over a chart, an **error** is an
 * alert in the danger surface. A mixed turn shows the reply and the view, in that
 * order, because the reply is the answer and the view is the evidence.
 *
 * Layout follows the app's responsive conventions: a single centred measure on
 * desktop so generated views stay readable, full-bleed on a phone. Charts and
 * tables are the content, so the measure is wider than a prose screen.
 */
import { Body, Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { Input } from '@/shared/ui/components/Input';
import { useTheme } from '@/shared/ui/theme';
import { useResponsiveLayout } from '@/shared/hooks/useResponsiveLayout';
import { t } from '@/i18n';
import { ViewSpecRenderer } from '@/lib/ai/v2/blocks/registry';
import { listConversationalIntents } from '@/lib/ai/v2/conversation/intents';
import { listSupportedIntents } from '@/lib/ai/v2/planner/deterministic';
import { Eraser, SendHorizontal, Sparkles } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';

import { CoachReply } from './CoachReply';
import { EngineBadge } from './EngineBadge';
import { FollowUpChips } from './FollowUpChips';
import { ReceiptAttachment } from './ReceiptAttachment';
import { TurnActions } from './TurnActions';
import { useAssistant } from '../hooks/useAssistant';
import { Button } from '@/shared/ui/components/Button';
import { usePrefersReducedMotion } from '../hooks/useStreamingText';

/** Both layers' own examples, so the empty state cannot advertise a dead end. */
const STARTERS = [
  ...listSupportedIntents().slice(0, 5).map((intent) => ({ kind: intent.kind, example: intent.example })),
  ...listConversationalIntents()
    .filter((intent) => ['planRequest', 'motivation', 'reflection'].includes(intent.kind))
    .map((intent) => ({ kind: intent.kind, example: intent.example })),
];

/** Desktop reads badly at full width; generated views get their own measure. */
const MAX_MEASURE = 860;

export function AssistantScreen() {
  const { colors, tokens } = useTheme();
  const { singleColumn } = useResponsiveLayout();
  const [draft, setDraft] = useState('');
  const [refineFor, setRefineFor] = useState<string | null>(null);
  const reduceMotion = usePrefersReducedMotion();

  const { conversation, ask, refine, busy, reset, confirmToolProposal, cancelToolProposal, engine } = useAssistant();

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
                  <TitleM accessibilityRole="header">{t('ai.empty_title')}</TitleM>
                </View>
                <Body className="text-subtext">{t('ai.empty_body')}</Body>
                {engine ? (
                  <Micro color="subtext" testID="ai-engine-hint">
                    {engine.substitutedFor
                      ? t('ai.engine_substituted_detail')
                      : t('ai.engine_hint', { engine: engine.label })}
                  </Micro>
                ) : null}
              </View>

              <View className="gap-2">
                <Micro className="text-subtext">{t('ai.try')}</Micro>
                <View className="flex-row flex-wrap" style={{ gap: tokens.radius.sm }}>
                  {STARTERS.map((starter) => (
                    <Pressable
                      key={starter.kind}
                      onPress={() => submit(starter.example)}
                      accessibilityRole="button"
                      accessibilityLabel={starter.example}
                      testID={`ai-suggestion-${starter.kind}`}
                      style={({ pressed }) => ({
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: pressed ? colors.cardAlt : colors.card,
                        paddingVertical: 8,
                        paddingHorizontal: 14,
                        minHeight: 44,
                        justifyContent: 'center',
                      })}
                    >
                      <Caption>{starter.example}</Caption>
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

                {/* The coach's answer, when there is one. Ahead of the view. */}
                {turn.reply ? <CoachReply turn={turn} reduceMotion={reduceMotion} /> : null}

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
                    <Body color="danger">{turn.error}</Body>
                  </View>
                ) : null}

                {turn.toolProposal ? (
                  <View
                    style={{ borderWidth: 1, borderColor: colors.border, borderRadius: tokens.radius.md, padding: 12, gap: 8 }}
                    testID={`ai-tool-proposal-${turn.id}`}
                  >
                    <Body>{t('ai.tool_proposal_ready')}</Body>
                    {Object.entries(turn.toolProposal.values)
                      .filter(([key]) => ['amount', 'categoryName', 'type', 'accountName', 'dayKey', 'description', 'name', 'durationMinutes', 'calories'].includes(key))
                      .map(([key, value]) => (
                        <Caption key={key} color="subtext">{`${proposalFieldLabel(key)}: ${proposalFieldValue(key, value, turn.toolProposal?.kind)}`}</Caption>
                      ))}
                    <View className="flex-row flex-wrap gap-2">
                      <Button
                        label={t('ai.tool_confirm')}
                        accessibilityLabel={t('ai.tool_confirm')}
                        onPress={() => void confirmToolProposal(turn.id)}
                        disabled={busy || turn.status === 'querying'}
                        testID={`ai-tool-confirm-${turn.id}`}
                      />
                      <Button
                        label={t('ai.tool_cancel')}
                        accessibilityLabel={t('ai.tool_cancel')}
                        variant="secondary"
                        onPress={() => cancelToolProposal(turn.id)}
                        disabled={busy || turn.status === 'querying'}
                        testID={`ai-tool-cancel-${turn.id}`}
                      />
                    </View>
                  </View>
                ) : null}
                {turn.toolResult ? <Caption color={turn.toolResult.ok ? 'success' : 'subtext'} testID={`ai-tool-result-${turn.id}`}>{turn.toolResult.message}</Caption> : null}

                {/* The data answer: one sentence over the view it produced. */}
                {turn.kind !== 'coaching' && turn.answer && !turn.reply ? (
                  <Body testID={`ai-answer-${turn.id}`}>{turn.answer}</Body>
                ) : null}

                {turn.spec ? (
                  <View testID={`ai-view-${turn.id}`}>
                    <ViewSpecRenderer spec={turn.spec} />
                  </View>
                ) : null}

                {turn.engine ? <EngineBadge engine={turn.engine} turnId={turn.id} /> : null}

                {turn.spec ? (
                  <TurnActions
                    turn={turn}
                    canRefine={turn.id === lastViewId}
                    onRefine={setRefineFor}
                  />
                ) : null}

                {turn.refinements.length > 0 ? (
                  <Micro color="subtext" testID={`ai-refinements-${turn.id}`}>
                    {turn.refinements.join(' · ')}
                  </Micro>
                ) : null}

                <FollowUpChips turn={turn} onAsk={submit} busy={busy} />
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
              <Caption color="subtext" testID="ai-refining-hint">
                {t('ai.refining')}
              </Caption>
              <Pressable
                onPress={() => setRefineFor(null)}
                accessibilityRole="button"
                accessibilityLabel={t('ai.cancel_refine')}
                testID="ai-cancel-refine"
                style={({ pressed }) => ({
                  minHeight: 44,
                  minWidth: 44,
                  justifyContent: 'center',
                  opacity: pressed ? tokens.opacity.pressed : 1,
                })}
              >
                <Caption color="subtext">{t('ai.cancel_refine')}</Caption>
              </Pressable>
            </View>
          ) : null}

          {/* The receipt attachment, in the composer where an attachment belongs.
              It is the only surface here that can write, and it never does so
              without an explicit confirm of the proposal it shows. */}
          <ReceiptAttachment />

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

function proposalFieldLabel(key: string): string {
  const keys: Record<string, string> = {
    amount: 'ai.tool_field_amount',
    categoryName: 'ai.tool_field_category',
    type: 'ai.tool_field_type',
    accountName: 'ai.tool_field_account',
    dayKey: 'ai.tool_field_date',
    description: 'ai.tool_field_description',
    name: 'ai.tool_field_workout',
    durationMinutes: 'ai.tool_field_duration',
    calories: 'ai.tool_field_calories',
  };
  return t(keys[key] as never);
}

function proposalFieldValue(key: string, value: unknown, kind?: 'transaction' | 'workout'): string {
  if (key === 'type' && kind === 'transaction') {
    return t(value === 'income' ? 'finance.kind_income' : 'finance.kind_expense');
  }
  return String(value);
}
