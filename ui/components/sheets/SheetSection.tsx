import { Micro } from '@/ui/components/Typography';
import React from 'react';
import { View } from 'react-native';

import { SHEET_FIELD_GAP, SHEET_LABEL_LETTER_SPACING } from './tokens';

type SheetSectionProps = {
  label?: string;
  hint?: string;
  children: React.ReactNode;
};

export function SheetSection({ label, hint, children }: SheetSectionProps) {
  return (
    <View style={{ gap: SHEET_FIELD_GAP }}>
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
