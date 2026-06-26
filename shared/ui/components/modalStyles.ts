import type { ThemeColors } from '@/shared/ui/theme';
import { tokens } from '@/shared/ui/theme';
import type { ViewStyle } from 'react-native';

export const MODAL_SURFACE_RADIUS = 18;
export const MODAL_SURFACE_BORDER_WIDTH = 1.5;

export const MODAL_HEADER_HORIZONTAL_PADDING = 14;
export const MODAL_HEADER_VERTICAL_PADDING = 10;

export const MODAL_BODY_CONTENT_STYLE: ViewStyle = {
  padding: 16,
  paddingBottom: 32,
  gap: 10,
};

export const MODAL_FOOTER_HORIZONTAL_PADDING = 16;
export const MODAL_FOOTER_TOP_PADDING = 10;

export const MODAL_TITLE_STYLE = {
  marginBottom: 0,
  fontSize: 30,
  lineHeight: 36,
  fontWeight: '800' as const,
};

export const MODAL_SUBTITLE_STYLE = {
  marginTop: 4,
  fontSize: 14,
  lineHeight: 18,
  fontWeight: '500' as const,
};

export function getModalSurfaceStyle(colors: ThemeColors): ViewStyle {
  return {
    width: '100%',
    maxWidth: 720,
    borderRadius: MODAL_SURFACE_RADIUS,
    borderWidth: MODAL_SURFACE_BORDER_WIDTH,
    borderColor: colors.border,
    backgroundColor: colors.card,
    overflow: 'hidden',
  };
}

export const MODAL_SHADOW_STYLE = tokens.shadows.sm;
