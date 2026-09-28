/**
 * The "ask anything" entry point — the screen's primary action.
 *
 * It runs the question inline through `useAssistant()`, the exact same hook
 * the `/ai` screen uses, so a suggestion chip and a typed question travel the
 * identical path: deterministic intent → guarded local SQL → `ViewSpec` →
 * `ViewSpecRenderer`. Nothing is invented here and nothing is pre-filled
 * into another screen, so the question genuinely travels with the user.
 *
 * The suggestions come from `listSupportedIntents()` rather than a hand-written
 * list, so a chip can never advertise a question the planner cannot answer.
 */
import { Badge } from '@/shared/ui/components/Badge';
import { Body, Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { Card } from '@/shared/ui/components/Card';
import { Chip } from '@/shared/ui/components/Chip';
import { Input } from '@/shared/ui/components/Input';
import { ViewSpecRenderer } from '@/lib/ai/v2/blocks/registry';
import { listSupportedIntents } from '@/lib/ai/v2/planner/deterministic';
import { useAssistant } from '@/domains/ai/hooks/useAssistant';
import { useResponsiveLayout } from '@/shared/hooks/useResponsiveLayout';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { Eraser, SendHorizontal, Sparkles } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { t } from '@/i18n';

const SUGGESTION_LIMIT_WIDE = 5;
const SUGGESTION_LIMIT_COMPACT = 3;

export function AskBar() {
  const { colors, tokens } = useTheme();
  const { singleColumn } = useResponsiveLayout();
  const router = useRouter();
  const { conversation, ask, reset, busy } = useAssistant();
  const [draft, setDraft] = useState('');

  const suggestions = useMemo(
    () => listSupportedIntents().slice(0, singleColumn ? SUGGESTION_LIMIT_COMPACT : SUGGESTION_LIMIT_WIDE),
    [singleColumn],
  );

  const submit = useCallback(
    (text: string) => {
      const question = text.trim();
      if (!question || busy) return;
      void ask(question);
      setDraft('');
    },
    [ask, busy],
  );

  const lastTurn = conversation.turns[conversation.turns.length - 1];
  const canSend = draft.trim().length > 0 && !busy;
  const isPending = Boolean(lastTurn && lastTurn.status !== 'idle' && lastTurn.status !== 'error');

  return (
    <Card testID="home-ask" style={[styles.card, { borderColor: colors.border }]}>
      <View style={styles.headingRow}>
        <Sparkles size={18} color={colors.primary} />
        <TitleM accessibilityRole="header" style={styles.headingText}>
          {t('home.ask.label')}
        </TitleM>
      </View>

      <View style={styles.composer}>
        <View style={styles.inputWrap}>
          <Input
            value={draft}
            onChangeText={setDraft}
            placeholder={t('home.ask.placeholder')}
            accessibilityLabel={t('home.ask.placeholder')}
            returnKeyType="send"
            blurOnSubmit={false}
            onSubmitEditing={() => submit(draft)}
            testID="home-ask-input"
          />
        </View>
        <Pressable
          onPress={() => submit(draft)}
          disabled={!canSend}
          accessibilityRole="button"
          accessibilityLabel={t('home.ask.send')}
          accessibilityState={{ disabled: !canSend }}
          testID="home-ask-send"
          style={({ pressed }) => [
            styles.send,
            {
              backgroundColor: canSend ? colors.primary : colors.cardAlt,
              opacity: canSend ? (pressed ? 0.85 : 1) : tokens.opacity.disabled,
            },
          ]}
        >
          <SendHorizontal size={20} color={canSend ? colors.onPrimary : colors.subtext} />
        </Pressable>
      </View>

      <View style={styles.suggestions}>
        <Micro color="subtext">{t('home.ask.try')}</Micro>
        <View style={styles.chips}>
          {suggestions.map((suggestion) => (
            <Chip
              key={suggestion.kind}
              onPress={() => submit(suggestion.example)}
              accessibilityLabel={suggestion.example}
              testID={`home-ask-suggestion-${suggestion.kind}`}
              style={styles.chip}
            >
              {suggestion.example}
            </Chip>
          ))}
        </View>
      </View>

      {lastTurn ? (
        <View style={styles.answer} testID="home-ask-answer">
          {isPending ? (
            <View
              style={styles.pending}
              accessibilityRole="progressbar"
              accessibilityLabel={t('home.ask.thinking')}
              testID="home-ask-pending"
            >
              <ActivityIndicator size="small" color={colors.primary} />
              <Caption color="subtext">{t('home.ask.thinking')}</Caption>
            </View>
          ) : null}

          {lastTurn.status === 'error' && lastTurn.error ? (
            <View
              style={[styles.error, { backgroundColor: colors.dangerSoft, borderRadius: tokens.radius.md }]}
              accessibilityRole="alert"
              testID="home-ask-error"
            >
              <Body color="danger">{lastTurn.error}</Body>
            </View>
          ) : null}

          {lastTurn.answer ? <Body testID="home-ask-answer-text">{lastTurn.answer}</Body> : null}
          {lastTurn.spec ? (
            <View testID="home-ask-view">
              <ViewSpecRenderer spec={lastTurn.spec} />
            </View>
          ) : null}

          <View style={styles.answerFooter}>
            <Badge
              label={t(`home.ask.source_${lastTurn.source}`)}
              tone={lastTurn.source === 'rules' ? 'neutral' : 'accent'}
            />
            <Pressable
              onPress={() => router.push('/ai')}
              accessibilityRole="button"
              accessibilityLabel={t('home.ask.open_assistant')}
              testID="home-ask-open-assistant"
              style={({ pressed }) => [styles.link, pressed && { opacity: tokens.opacity.pressed }]}
            >
              <Caption color="primary">{t('home.ask.open_assistant')}</Caption>
            </Pressable>
            <Pressable
              onPress={reset}
              accessibilityRole="button"
              accessibilityLabel={t('home.ask.reset')}
              testID="home-ask-reset"
              style={({ pressed }) => [styles.iconButton, pressed && { opacity: tokens.opacity.pressed }]}
            >
              <Eraser size={16} color={colors.subtext} />
            </Pressable>
          </View>
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, borderWidth: 1 },
  headingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headingText: { flex: 1 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  inputWrap: { flex: 1 },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestions: { gap: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { maxWidth: '100%' },
  answer: { gap: 10, paddingTop: 4 },
  pending: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  error: { padding: 12 },
  answerFooter: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  link: { minHeight: 44, justifyContent: 'center' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
