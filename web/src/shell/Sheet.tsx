import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Box, Drawer } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { t } from '../copy/en';

/**
 * Sheet primitive (redesign task 09, D8; A8 for real-device checks).
 * One reusable right-side/bottom sheet wrapping Mantine Drawer:
 * 440px right on desktop (≥sm), bottom sheet on mobile with content
 * capped at 92dvh. Scrim click and Esc close (Drawer defaults,
 * verified in consumers' e2e), focus is trapped by Drawer and
 * explicitly restored to the invoking element on close, the dialog
 * is labelled by its title, and the optional footer sticks to the
 * sheet bottom. First consumers: Add transaction (12), account
 * (13), measurement detail (17).
 */
export function Sheet({
  opened,
  onClose,
  title,
  children,
  footer,
  testId = 'sheet',
  error,
}: {
  opened: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  testId?: string;
  /** Rendered inside the sheet, above the content: a sheet's own errors
   *  must not hide behind its overlay (the page-level alert does). */
  error?: string | null;
}) {
  // Synchronous first-render breakpoint: flipping Drawer's
  // position/size after mount wedges its transition state.
  const mediaQuery = useMediaQuery('(min-width: 48em)');
  const [initialDesktop] = useState(
    () => typeof window === 'undefined' || window.matchMedia('(min-width: 48em)').matches,
  );
  const isDesktop = mediaQuery ?? initialDesktop;
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (opened) {
      previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
    } else if (previouslyFocusedRef.current) {
      previouslyFocusedRef.current.focus?.();
      previouslyFocusedRef.current = null;
    }
  }, [opened]);

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position={isDesktop ? 'right' : 'bottom'}
      size={isDesktop ? 440 : 'auto'}
      withCloseButton
      closeButtonProps={{ 'aria-label': t('common.close') }}
      title={title}
      aria-label={title}
      data-testid={testId}
      padding="lg"
      overlayProps={{ opacity: 0.55 }}
      styles={
        isDesktop
          ? undefined
          : { content: { maxHeight: '92dvh', paddingBottom: 'env(safe-area-inset-bottom)' } }
      }
    >
      {error && <Alert color="red" data-testid={`${testId}-error`}>{error}</Alert>}
      {children}
      {footer && (
        <Box
          style={{
            position: 'sticky',
            bottom: 0,
            backgroundColor: 'var(--rz-surface)',
            paddingTop: 12,
            marginTop: 16,
          }}
        >
          {footer}
        </Box>
      )}
    </Drawer>
  );
}
