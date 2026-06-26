import { Caption } from '@/shared/ui/components/Typography';
import React from 'react';

import { SHEET_LABEL_LETTER_SPACING } from './tokens';

type FieldLabelProps = {
  children: React.ReactNode;
};

export function FieldLabel({ children }: FieldLabelProps) {
  return <Caption style={{ letterSpacing: SHEET_LABEL_LETTER_SPACING }}>{children}</Caption>;
}
