import React from 'react';
import { Text } from 'react-native';

const STAT_ICON_SIZE = 20;
const STAT_ICON_LINE_HEIGHT = 24;

type StatIconProps = {
  emoji: string;
};

/**
 * Fixed-size emoji icon for use as a StatCard's `leading` element.
 *
 * Why this exists: emoji embedded directly inside a label string
 * (e.g. `"💰\nTOTAL"`) get scaled together with the text by
 * `adjustsFontSizeToFit`. Longer labels (e.g. "MENSUALIDAD") shrink
 * more than short ones (e.g. "TOTAL"), which also shrinks the emoji
 * line by a different amount — causing icons across a row of StatCards
 * to render at visibly different sizes/heights even though every card
 * uses the same layout props.
 *
 * Rendering the emoji here, outside the label, with an explicit
 * fontSize/lineHeight, keeps every icon's box identical regardless of
 * how much the neighboring label text shrinks.
 */
export function StatIcon({ emoji }: StatIconProps) {
  return (
    <Text
      style={{
        fontSize: STAT_ICON_SIZE,
        lineHeight: STAT_ICON_LINE_HEIGHT,
        textAlign: 'center',
      }}
    >
      {emoji}
    </Text>
  );
}
