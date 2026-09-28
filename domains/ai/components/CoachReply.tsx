/**
 * The coach's reply.
 *
 * This is the answer when the turn was coaching rather than analytical, so it
 * gets the treatment the answer deserves: a full-width tinted panel with an
 * accent rule, set larger than the surrounding chrome, and the profile facts that
 * back it folded into one quiet line underneath. The order is the argument — the
 * prose is what was asked for, the numbers are the receipt.
 *
 * The facts line is deliberately small and unlabelled per fact. A reply cites at
 * most a handful of derived numbers, and listing them as a stat row would
 * out-shout the sentence they are supporting.
 */
import { Micro, TitleM } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { t } from '@/i18n';
import { MessageCircle } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';

import { useStreamingText } from '../hooks/useStreamingText';
import type { ChatTurn } from '../hooks/useAssistant';

type CoachReplyProps = {
  turn: ChatTurn;
  /** `null` while the platform has not answered; the reveal is skipped then. */
  reduceMotion: boolean | null;
};

export function CoachReply({ turn, reduceMotion }: CoachReplyProps) {
  const { colors, tokens } = useTheme();
  const { shown } = useStreamingText(turn.reply ?? '', reduceMotion);

  if (!turn.reply) return null;

  return (
    <View
      style={{
        gap: tokens.spacing[8],
        backgroundColor: colors.accentSoft,
        borderLeftWidth: 3,
        borderLeftColor: colors.accent,
        borderRadius: tokens.radius.md,
        paddingVertical: 12,
        paddingHorizontal: tokens.spacing[12],
      }}
      testID={`ai-reply-${turn.id}`}
    >
      <View className="flex-row items-center gap-2">
        <MessageCircle size={14} color={colors.accent} />
        <Micro color="subtext" testID={`ai-reply-label-${turn.id}`}>
          {t('ai.reply_label')}
        </Micro>
      </View>

      <TitleM testID={`ai-reply-text-${turn.id}`}>{shown}</TitleM>

      {turn.replyFacts && turn.replyFacts.length > 0 ? (
        <Micro color="subtext" testID={`ai-reply-facts-${turn.id}`}>
          {t('ai.reply_facts', { facts: turn.replyFacts.map((key) => t(`ai.fact_${key}`)).join(' · ') })}
        </Micro>
      ) : null}
    </View>
  );
}
