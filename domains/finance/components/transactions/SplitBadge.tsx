import { t } from "@/i18n";
import { Badge } from "@/shared/ui/components/Badge";
import { useTheme } from "@/shared/ui/theme";
import React from "react";

type SplitBadgeProps = {
  count?: number;
};

export function SplitBadge({ count }: SplitBadgeProps) {
  // useTheme remainder: Badge dotColor takes a string value, not a var.
  const { colors } = useTheme();
  const label = count && count > 1
    ? `${t("finance.split_badge")} · ${count}`
    : t("finance.split_badge");

  return (
    <Badge
      tone="primary"
      label={label}
      dotColor={colors.primary}
      accessibilityLabel={label}
    />
  );
}
