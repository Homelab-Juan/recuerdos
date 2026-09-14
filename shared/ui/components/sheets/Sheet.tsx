import { t } from '@/i18n';
import React from 'react';
import { useWindowDimensions } from 'react-native';

import { SharedEditorModal } from '@/shared/ui/components/SharedEditorModal';
import { Body } from '@/shared/ui/components/Typography';

import { SheetFooterActions } from './SheetFooterActions';
import {
  SHEET_WIDTH_CENTER_MAX,
  SHEET_WIDTH_MIN
} from './tokens';

type EditFooter = {
  cancel?: { onPress: () => void; label?: string };
  save?: { onPress: () => void; label: string; disabled?: boolean; loading?: boolean; variant?: 'primary' | 'standard' };
  destructive?: { onPress: () => void; label: string; disabled?: boolean; loading?: boolean };
};

type FilterFooter = {
  primary: { label: string; onPress: () => void; disabled?: boolean; loading?: boolean };
  secondary?: { label: string; onPress: () => void; disabled?: boolean };
};

type DetailFooter = {
  actions: { label: string; onPress: () => void; variant?: 'primary' | 'secondary' | 'danger' }[];
};

type SingleFooter = {
  action: { label: string; onPress: () => void; variant?: 'primary' | 'secondary' | 'danger'; disabled?: boolean; loading?: boolean };
};

export type SheetProps = {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  /**
   * Mode picks the default footer layout and visual treatment.
   * - 'edit' → cancel + save (optionally + destructive) footer.
   * - 'filter' → secondary + primary full-width footer (no cancel).
   * - 'detail' → free-form action array.
   * - 'list' → single primary close button.
   * - 'single' → single button (one action).
   */
  mode: 'edit' | 'filter' | 'detail' | 'list' | 'single';
  /** Position preset. Default: 'center'. 'bottom' is used for bottom-sheet lists. */
  sheetPosition?: 'center' | 'bottom';
  /** Custom footer. If provided, overrides the default footer for the mode. */
  footer?: React.ReactNode;
  /** Per-mode typed footer used to build the standard footer. */
  footerActions?: EditFooter | FilterFooter | DetailFooter | SingleFooter;
  /** Render in the header's right side (replaces the close button when set). */
  headerRight?: React.ReactNode;
  /** Inline error message rendered above the footer. */
  error?: string | null;
  /** Override horizontal padding around the sheet surface. */
  bodyPadding?: number;
  /** Disable the internal scroll view (used when body is a list). */
  scrollable?: boolean;
  /** maxBodyHeight when scrollable=false. */
  maxBodyHeight?: number;
  /** Override sheet width (defaults to a sensible value per position). */
  width?: number;
  /** Override max height. */
  maxHeight?: number;
};

export function Sheet(props: SheetProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isBottom = props.sheetPosition === 'bottom';
  const horizontalPadding = isBottom ? 0 : Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const defaultWidth = isBottom
    ? windowWidth
    : Math.min(SHEET_WIDTH_CENTER_MAX, Math.max(SHEET_WIDTH_MIN, windowWidth - horizontalPadding * 2));
  const sheetWidth = props.width ?? defaultWidth;
  const sheetMaxHeight = props.maxHeight ?? Math.max(props.maxBodyHeight ?? 320, windowHeight - 24);

  const bodyContentContainerStyle = React.useMemo(
    () => ({
      gap: 20,
      padding: props.bodyPadding ?? 16,
    }),
    [props.bodyPadding],
  );

  const defaultFooter = React.useMemo<React.ReactNode>(() => {
    if (props.footer) return props.footer;
    if (props.footerActions) {
      const fa = props.footerActions;
      if (props.mode === 'edit' && ('cancel' in fa || 'save' in fa || 'destructive' in fa)) {
        return (
          <SheetFooterActions
            layout="edit"
            {...(fa.cancel ? { cancel: fa.cancel } : {})}
            {...(fa.save ? { save: fa.save } : {})}
            {...(fa.destructive ? { destructive: fa.destructive } : {})}
          />
        );
      }
      if (props.mode === 'filter' && 'primary' in fa) {
        return (
          <SheetFooterActions
            layout="filter"
            primary={fa.primary}
            {...(fa.secondary ? { secondary: fa.secondary } : {})}
          />
        );
      }
      if (props.mode === 'detail' && 'actions' in fa) {
        return <SheetFooterActions layout="detail" actions={fa.actions} />;
      }
      if (props.mode === 'list' && 'actions' in fa) {
        // For list mode, the first action is treated as a single-button footer
        // (e.g. close). If a single action is provided, render as 'single'.
        if (fa.actions.length === 1) {
          return (
            <SheetFooterActions
              layout="single"
              action={{
                label: fa.actions[0].label,
                onPress: fa.actions[0].onPress,
                variant: fa.actions[0].variant,
              }}
            />
          );
        }
        return <SheetFooterActions layout="detail" actions={fa.actions} />;
      }
      if (props.mode === 'list' && 'action' in fa) {
        return <SheetFooterActions layout="single" action={fa.action} />;
      }
      if (props.mode === 'single' && 'action' in fa) {
        return <SheetFooterActions layout="single" action={fa.action} />;
      }
    }
    // Sensible defaults per mode if no footer is provided.
    if (props.mode === 'single') {
      return (
        <SheetFooterActions
          layout="single"
          action={{ label: t('common.close'), onPress: props.onClose }}
        />
      );
    }
    if (props.mode === 'list') {
      return (
        <SheetFooterActions
          layout="single"
          action={{ label: t('common.close'), onPress: props.onClose }}
        />
      );
    }
    if (props.mode === 'detail') {
      return (
        <SheetFooterActions
          layout="single"
          action={{ label: t('common.close'), onPress: props.onClose }}
        />
      );
    }
    return null;
  }, [props.footer, props.footerActions, props.mode, props.onClose]);

  return (
    <SharedEditorModal
      visible={props.visible}
      title={props.title}
      {...(props.subtitle ? { subtitle: props.subtitle } : {})}
      onClose={props.onClose}
      width={sheetWidth}
      maxHeight={sheetMaxHeight}
      horizontalPadding={horizontalPadding}
      verticalPadding={verticalPadding}
      bodyContentContainerStyle={bodyContentContainerStyle}
      footer={
        <>
          {defaultFooter}
          {props.error ? (
            <Body color="danger" style={{ marginTop: 6, fontWeight: '600' }}>
              {props.error}
            </Body>
          ) : null}
        </>
      }
      sheetPosition={isBottom ? 'bottom' : 'center'}
      bodyScrollable={props.scrollable ?? true}
      {...(props.headerRight ? { headerRight: props.headerRight } : {})}
    >
      {props.children}
    </SharedEditorModal>
  );
}
