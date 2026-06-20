import { Micro } from '@/ui/components/Typography';
import React from 'react';

import { SHEET_LABEL_LETTER_SPACING } from './tokens';

type FieldLabelProps = {
  children: React.ReactNode;
};

export function FieldLabel({ children }: FieldLabelProps) {
  return <Micro style={{ letterSpacing: SHEET_LABEL_LETTER_SPACING }}>{children}</Micro>;
}
