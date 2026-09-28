/**
 * Follow-up chips under a resolved turn.
 *
 * Every chip is a question the assistant can actually answer *from the turn above
 * it* — that is what `suggestionsForTurn` guarantees, and it is why the list is
 * derived rather than written down. A regrouping appears only when the previous
 * query has the join to regroup on; a planner intent appears only if it has not
 * been asked yet.
 *
 * Not rendered for a failed turn. Offering a next step after an error walks the
 * user further into whatever just broke.
 */
import { Caption, Micro } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { t } from '@/i18n';
import { ArrowRight } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';

import type { Suggestion } from '../assistant/suggestions';
import type { ChatTurn } from '../hooks/useAssistant';

const MIN_TOUCH = 44;

type FollowUpChipsProps = {
  turn: ChatTurn;
  onAsk: (question: string) => void;
  busy: boolean;
};

export function FollowUpChips({ turn, onAsk, busy }: FollowUpChipsProps) {
  const { colors, tokens } = useTheme();
  const chips = turn.suggestions ?? [];
  if (chips.length === 0 || turn.status !== 'idle') return null;

  return (
    <View style={{ gap: 6 }} testID={`ai-followups-${turn.id}`}>
      <View className="flex-row items-center gap-2">
        <ArrowRight size={13} color={colors.subtext} />
        <Micro color="subtext">{t('ai.followups_label')}</Micro>
      </View>

      <View className="flex-row flex-wrap" style={{ gap: tokens.radius.sm }}>
        {chips.map((chip: Suggestion) => (
          <Pressable
            key={chip.id}
            onPress={() => onAsk(chip.label)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={chip.label}
            accessibilityState={{ disabled: busy }}
            testID={`ai-followup-${turn.id}-${chip.id}`}
            style={({ pressed }) => ({
              borderRadius: 999,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.cardAlt : colors.card,
              paddingVertical: 8,
              paddingHorizontal: 12,
              minHeight: MIN_TOUCH,
              justifyContent: 'center',
              opacity: busy ? tokens.opacity.disabled : 1,
            })}
          >
            <Caption>{chip.label}</Caption>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
