import { t } from "@/i18n";
import type { Id } from "@/lib/convex/queries";
import { Body, Caption, ThemedCard } from "@/ui/components";
import { useTheme } from "@/ui/theme";
import { useCallback, useMemo } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { formatFinanceAmount } from "../../utils";
import { useTransferAllocation, type AllocationLine } from "../../hooks/useTransferAllocation";

export type TransferAllocatorProps = {
  pillar: "savings" | "investment" | undefined;
  transactionAmount: number;
  onChange: (
    allocations: { ruleId: Id<"finance_budget_rules">; amount: number; order?: number }[],
    summary: { net: number; isValid: boolean },
  ) => void;
};

export function TransferAllocator({
  pillar,
  transactionAmount,
  onChange,
}: TransferAllocatorProps) {
  const { colors } = useTheme();
  const alloc = useTransferAllocation(pillar, transactionAmount);

  // Bubble the allocations up to the parent whenever they change.
  // We only emit when valid; the parent can decide what to do with
  // invalid intermediates (e.g. disable submit).
  const emit = useCallback(() => {
    onChange(alloc.toAllocations(transactionAmount), {
      net: alloc.net,
      isValid: alloc.isValid,
    });
  }, [alloc, onChange, transactionAmount]);

  // Recompute and emit on every line change.
  const lastEmitted = useMemo(() => {
    emit();
    return alloc;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alloc.lines, alloc.net, alloc.isValid]);

  void lastEmitted;

  if (alloc.availableGoals.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <Caption color="subtext">
          {t("finance.budget_rules_no_categories")}
        </Caption>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Body style={[styles.title, { color: colors.text }]}>
          {t("finance.transaction.allocate_to_goals")}
        </Body>
        <Pressable
          onPress={alloc.distributeEvenly}
          style={({ pressed }) => [
            styles.distributeButton,
            {
              borderColor: colors.border,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Caption style={styles.distributeLabel}>
            {t("finance.transaction.distribute_evenly")}
          </Caption>
        </Pressable>
      </View>

      {alloc.lines.map((line) => (
        <AllocatorRow
          key={line.ruleId}
          line={line}
          transactionAmount={transactionAmount}
          onSetPercentage={(pct) => alloc.setPercentage(line.ruleId, pct)}
          onToggleSign={() =>
            alloc.setSign(line.ruleId, line.sign === "+" ? "-" : "+")
          }
        />
      ))}

      <RunningTotals
        sumPositive={alloc.sumPositive}
        sumNegative={alloc.sumNegative}
        net={alloc.net}
        transactionAmount={transactionAmount}
        isValid={alloc.isValid}
      />
    </View>
  );
}

type AllocatorRowProps = {
  line: AllocationLine;
  transactionAmount: number;
  onSetPercentage: (pct: number) => void;
  onToggleSign: () => void;
};

function AllocatorRow({
  line,
  transactionAmount,
  onSetPercentage,
  onToggleSign,
}: AllocatorRowProps) {
  const { colors } = useTheme();
  const isWithdraw = line.sign === "-";
  const value = (line.percentage / 100) * Math.abs(transactionAmount);
  const cappedValue = isWithdraw
    ? Math.min(value, line.currentValue)
    : value;

  return (
    <ThemedCard style={styles.row} contentStyle={styles.rowContent}>
      <View style={styles.rowTop}>
        <View style={styles.rowTextBlock}>
          <Body style={styles.rowName}>{line.name}</Body>
          <Caption color="subtext" style={styles.rowSubtitle}>
            {formatFinanceAmount(line.currentValue)} / {formatFinanceAmount(line.targetAmount)}
          </Caption>
        </View>
        <View style={styles.rowAmounts}>
          <Body
            style={[
              styles.rowValue,
              {
                color: isWithdraw
                  ? colors.danger
                  : value > 0
                  ? colors.success
                  : colors.text,
              },
            ]}
          >
            {isWithdraw ? "−" : "+"}
            {formatFinanceAmount(cappedValue)}
          </Body>
          <Pressable
            onPress={onToggleSign}
            style={({ pressed }) => [
              styles.signToggle,
              {
                borderColor: isWithdraw ? colors.danger : colors.success,
                backgroundColor: isWithdraw
                  ? colors.danger + "20"
                  : colors.success + "20",
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Caption
              style={[
                styles.signLabel,
                { color: isWithdraw ? colors.danger : colors.success },
              ]}
            >
              {isWithdraw ? "Retirar" : "Aportar"}
            </Caption>
          </Pressable>
        </View>
      </View>

      <View style={styles.percentRow}>
        <View style={styles.sliderTrack}>
          <View
            style={[
              styles.sliderFill,
              {
                width: `${line.percentage}%`,
                backgroundColor: isWithdraw ? colors.danger : colors.success,
              },
            ]}
          />
        </View>
        <View
          style={[
            styles.percentInputWrapper,
            { borderColor: colors.border, backgroundColor: colors.background },
          ]}
        >
          <TextInput
            value={String(line.percentage)}
            onChangeText={(text) => {
              const parsed = Number.parseFloat(text.replace(",", "."));
              onSetPercentage(Number.isFinite(parsed) ? parsed : 0);
            }}
            keyboardType="decimal-pad"
            style={[styles.percentInput, { color: colors.text }]}
          />
          <Caption color="subtext" style={styles.percentSign}>
            %
          </Caption>
        </View>
      </View>
    </ThemedCard>
  );
}

function RunningTotals({
  sumPositive,
  sumNegative,
  net,
  transactionAmount,
  isValid,
}: {
  sumPositive: number;
  sumNegative: number;
  net: number;
  transactionAmount: number;
  isValid: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.totalsRow,
        {
          backgroundColor: colors.card,
          borderColor: isValid ? colors.border : colors.danger,
        },
      ]}
    >
      <View style={styles.totalsItem}>
        <Caption color="subtext">Σ +</Caption>
        <Body style={[styles.totalsValue, { color: colors.success }]}>
          {formatFinanceAmount(sumPositive)}
        </Body>
      </View>
      <View style={styles.totalsItem}>
        <Caption color="subtext">Σ −</Caption>
        <Body style={[styles.totalsValue, { color: colors.danger }]}>
          {formatFinanceAmount(sumNegative)}
        </Body>
      </View>
      <View style={styles.totalsItem}>
        <Caption color="subtext">Neto</Caption>
        <Body
          style={[
            styles.totalsValue,
            {
              color: isValid ? colors.text : colors.danger,
              fontWeight: "700",
            },
          ]}
        >
          {formatFinanceAmount(net)} / {formatFinanceAmount(Math.abs(transactionAmount))}
        </Body>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  emptyContainer: {
    paddingVertical: 8,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: {
    fontWeight: "700",
    fontSize: 13,
    letterSpacing: 1,
  },
  distributeButton: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
  },
  distributeLabel: {
    fontWeight: "600",
    fontSize: 11,
  },
  row: {
    marginVertical: 2,
  },
  rowContent: {
    padding: 10,
    gap: 8,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  rowTextBlock: {
    flex: 1,
  },
  rowName: {
    fontWeight: "600",
  },
  rowSubtitle: {
    marginTop: 2,
  },
  rowAmounts: {
    alignItems: "flex-end",
    gap: 4,
  },
  rowValue: {
    fontWeight: "700",
  },
  signToggle: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
  },
  signLabel: {
    fontWeight: "700",
    fontSize: 10,
  },
  percentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sliderTrack: {
    flex: 1,
    height: 6,
    backgroundColor: "rgba(0,0,0,0.1)",
    borderRadius: 3,
    overflow: "hidden",
  },
  sliderFill: {
    height: "100%",
    borderRadius: 3,
  },
  percentInputWrapper: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    minWidth: 70,
  },
  percentInput: {
    flex: 1,
    fontWeight: "700",
    textAlign: "right",
    fontSize: 14,
    paddingVertical: 0,
  },
  percentSign: {
    marginLeft: 4,
  },
  totalsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 4,
  },
  totalsItem: {
    alignItems: "center",
    flex: 1,
  },
  totalsValue: {
    fontWeight: "700",
  },
});
