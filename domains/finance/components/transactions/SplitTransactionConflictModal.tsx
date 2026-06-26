// Modal shown when the server rejects a split save with a
// `split_conflict` ConvexError. The user can choose to "Reload"
// (re-fetch the latest split items and re-populate the form,
// discarding their unsaved changes) or "Keep editing" (dismiss and
// continue with their current draft, which will likely fail again
// if they save without reloading).

import { t } from "@/i18n";
import { Body, Button } from "@/shared/ui/components";
import { Sheet } from "@/shared/ui/components/sheets/Sheet";
import React from "react";

type SplitTransactionConflictModalProps = {
  visible: boolean;
  onReload: () => void;
  onKeepEditing: () => void;
};

export function SplitTransactionConflictModal({
  visible,
  onReload,
  onKeepEditing,
}: SplitTransactionConflictModalProps) {
  return (
    <Sheet
      visible={visible}
      onClose={onKeepEditing}
      mode="single"
      title={t("finance.split_conflict_title")}
      footerActions={{
        cancel: { onPress: onKeepEditing },
        save: {
          onPress: onReload,
          label: t("finance.split_conflict_reload"),
        },
      }}
    >
      <Body>{t("finance.split_conflict_body")}</Body>
      <Button
        label={t("finance.split_conflict_keep")}
        variant="standard"
        fullWidth
        onPress={onKeepEditing}
      />
    </Sheet>
  );
}
