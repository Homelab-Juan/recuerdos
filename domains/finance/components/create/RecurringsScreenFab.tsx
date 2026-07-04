import { t } from "@/i18n";
import { FloatingActionButton } from "@/shared/ui/components";
import { Sheet } from "@/shared/ui/components/sheets/Sheet";
import { useCallback, useState } from "react";
import { View } from "react-native";

export type RecurringsScreenFabProps = {
  onAddRecurring: () => void;
  onAddLoan: () => void;
};

export function RecurringsScreenFab({ onAddRecurring, onAddLoan }: RecurringsScreenFabProps) {
  const [isOpen, setIsOpen] = useState(false);

  const handleAddRecurring = useCallback(() => {
    setIsOpen(false);
    onAddRecurring();
  }, [onAddRecurring]);

  const handleAddLoan = useCallback(() => {
    setIsOpen(false);
    onAddLoan();
  }, [onAddLoan]);

  return (
    <>
      <FloatingActionButton
        onPress={() => setIsOpen(true)}
        accessibilityLabel={t('finance.add_recurring')}
      />

      <Sheet
        visible={isOpen}
        title={t('finance.planning')}
        onClose={() => setIsOpen(false)}
        mode="detail"
        sheetPosition="bottom"
        footerActions={{
          actions: [
            {
              label: t('finance.add_recurring_button'),
              onPress: handleAddRecurring,
              variant: 'primary',
            },
            {
              label: t('finance.add_loan_button'),
              onPress: handleAddLoan,
              variant: 'primary',
            },
          ],
        }}
      >
        <View />
      </Sheet>
    </>
  );
}
