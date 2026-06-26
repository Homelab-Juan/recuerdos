import { Body, Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View, type TextStyle, type ViewStyle } from 'react-native';

import { SHEET_FIELD_GAP, SHEET_LABEL_LETTER_SPACING } from './tokens';

type SheetSectionProps = {
  label?: string;
  hint?: string;
  children: React.ReactNode;
  /**
   * Gap between the label, the children, and the optional hint.
   * Defaults to SHEET_FIELD_GAP (8px). Editors and detail forms that
   * need a bit more breathing room pass a larger value.
   */
  gap?: number;
  /**
   * Extra space ABOVE the section (added as marginTop on the root
   * View). Use this when you want more space between this section's
   * label and the previous section's last element without increasing
   * the gap between the label and its children.
   */
  topGap?: number;
  /** Override label typography (deep-merged into the default Body style). */
  labelStyle?: TextStyle;
  style?: ViewStyle;
};

export function SheetSection({ label, hint, children, gap, topGap, labelStyle, style }: SheetSectionProps) {
  const { colors } = useTheme();
  return (
    <View style={[{ gap: gap ?? SHEET_FIELD_GAP, marginTop: topGap ?? 0 }, style]}>
      {label ? (
        <Body
          style={[
            {
              letterSpacing: SHEET_LABEL_LETTER_SPACING,
              textTransform: 'uppercase',
              fontWeight: '700',
              color: colors.text,
            },
            labelStyle,
          ]}
        >
          {label}
        </Body>
      ) : null}
      {children}
      {hint ? <Caption style={{ opacity: 0.8 }}>{hint}</Caption> : null}
    </View>
  );
}
