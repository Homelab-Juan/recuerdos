import { t } from '@/i18n';
import { Body } from '@/shared/ui/components/Typography';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks/useResponsiveLayout';
import { useTheme } from '@/shared/ui/theme';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import React, { type ReactNode } from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';

import { SHEET_FIELD_GAP, SHEET_LABEL_LETTER_SPACING } from '@/shared/ui/components/sheets/tokens';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';

type FormSectionProps = {
  id: string;
  label: string;
  /**
   * Whether this section is currently expanded (mobile collapsible
   * mode only). On desktop the section is always fully visible.
   */
  open: boolean;
  onToggle: (id: string) => void;
  children: ReactNode;
  topGap?: number;
  style?: ViewStyle;
};

/**
 * FA2 (proposal §7.5): sectioned form block.
 *
 * - Desktop (wide) and large-font mode: a plain labeled group, always
 *   visible (no collapse affordance).
 * - Narrow viewports: a collapsible section with a chevron toggle;
 *   the parent owns the `open` state (the first section starts open,
 *   the rest start collapsed).
 */
export function FormSection({ id, label, open, onToggle, children, topGap = 0, style }: FormSectionProps) {
  // useTheme remainder: chevron `colors.subtext` is a string icon prop.
  const { colors } = useTheme();
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const collapsible = !wide && !singleColumn;

  if (!collapsible) {
    return (
      <SheetSection label={label} topGap={topGap} style={style}>
        {children}
      </SheetSection>
    );
  }

  return (
    <View style={[{ marginTop: topGap, gap: SHEET_FIELD_GAP }, style]}>
      <Pressable
        onPress={() => onToggle(id)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${label}, ${open ? t('finance.section_collapse') : t('finance.section_expand')}`}
      >
        <View className="flex-row items-center gap-2" style={{ paddingVertical: 2 }}>
          <Body
            color="text"
            style={{
              letterSpacing: SHEET_LABEL_LETTER_SPACING,
              textTransform: 'uppercase',
              fontWeight: '700',
              flex: 1,
            }}
          >
            {label}
          </Body>
          {open ? (
            <ChevronDown size={16} color={colors.subtext} />
          ) : (
            <ChevronRight size={16} color={colors.subtext} />
          )}
        </View>
      </Pressable>
      {open ? (
        <View style={{ gap: SHEET_FIELD_GAP }}>{children}</View>
      ) : null}
    </View>
  );
}
