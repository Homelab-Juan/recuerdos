import { t } from '@/i18n';
import React, { createContext, useCallback, useContext, useState } from 'react';
import { Alert, Platform } from 'react-native';

import { ConfirmDialog } from './ConfirmDialog';

type ConfirmOptions = {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel?: () => void;
};

type ConfirmContextValue = {
  showOnWeb: (options: ConfirmOptions) => void;
};

const ConfirmContext = createContext<ConfirmContextValue>({
  showOnWeb: () => {},
});

export function ConfirmDialogProvider({ children }: { children: React.ReactNode }) {
  const [dialogOptions, setDialogOptions] = useState<ConfirmOptions | null>(null);

  const showOnWeb = useCallback((options: ConfirmOptions) => {
    setDialogOptions(options);
  }, []);

  return (
    <ConfirmContext.Provider value={{ showOnWeb }}>
      {children}
      {dialogOptions ? (
        <ConfirmDialog
          visible={!!dialogOptions}
          title={dialogOptions.title}
          message={dialogOptions.message}
          confirmLabel={dialogOptions.confirmLabel}
          cancelLabel={dialogOptions.cancelLabel}
          destructive={dialogOptions.destructive}
          onConfirm={() => {
            dialogOptions.onConfirm();
            setDialogOptions(null);
          }}
          onCancel={() => {
            dialogOptions.onCancel?.();
            setDialogOptions(null);
          }}
        />
      ) : null}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const { showOnWeb } = useContext(ConfirmContext);

  const showConfirm = useCallback(
    (options: ConfirmOptions) => {
      if (Platform.OS === 'web') {
        showOnWeb(options);
      } else {
        Alert.alert(
          options.title,
          options.message,
          [
            {
              text: options.cancelLabel ?? t('common.cancel'),
              style: 'cancel',
              onPress: options.onCancel,
            },
            {
              text: options.confirmLabel ?? t('common.delete'),
              style: options.destructive ? 'destructive' : 'default',
              onPress: options.onConfirm,
            },
          ],
        );
      }
    },
    [showOnWeb],
  );

  return { showConfirm };
}
