import { t } from "@/i18n";
import { FloatingActionButton } from "@/shared/ui/components";
import { useCallback } from "react";

export type AccountScreenFabProps = {
  onPress: () => void;
};

export function AccountScreenFab({ onPress }: AccountScreenFabProps) {
  const handlePress = useCallback(() => {
    onPress();
  }, [onPress]);

  return (
    <FloatingActionButton
      onPress={handlePress}
      accessibilityLabel={t('finance.add_account')}
    />
  );
}
