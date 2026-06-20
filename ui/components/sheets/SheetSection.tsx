import { Micro } from '@/ui/components/Typography';
import React from 'react';
import { View, type ViewStyle } from 'react-native';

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
  style?: ViewStyle;
};

export function SheetSection({ label, hint, children, gap, topGap, style }: SheetSectionProps) {
  return (
    <View style={[{ gap: gap ?? SHEET_FIELD_GAP, marginTop: topGap ?? 0 }, style]}>
      {label ? (
        <Micro
          style={{
            letterSpacing: SHEET_LABEL_LETTER_SPACING,
          }}
        >
          {label}
        </Micro>
      ) : null}
      {children}
      {hint ? <Micro style={{ opacity: 0.8 }}>{hint}</Micro> : null}
    </View>
  );
}
