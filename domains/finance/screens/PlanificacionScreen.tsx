import { StyleSheet, View } from "react-native";

import { t } from "@/i18n";
import { Body, Caption, EmptyState, ThemedCard } from "@/ui/components";
import { Screen } from "@/ui/layout";
import { useTheme } from "@/ui/theme";

import { GlobalCreateFab } from "../components";
import { formatFinanceAmount } from "../utils";
import {
  useFinancePlanningData,
  usePlanificacionData,
  type PlanificacionGoalRow,
  type PlanificacionRuleRow,
} from "../hooks";

export function PlanificacionScreen() {
  const newData = usePlanificacionData();
  // Keep the legacy data hook for the loans and recurring sections
  // that are unchanged in this PR. They will be removed in the
  // narrow phase.
  const planning = useFinancePlanningData();

  if (newData.isLoading || planning.isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={["left", "right"]}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Body>{t("common.loading")}</Body>
        </View>
      </Screen>
    );
  }

  return (
    <>
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={["left", "right"]}>
        <PillarsSections data={newData} />
        <RecurringSection recurring={planning.recurringRows} />
        <LoansSection loans={planning.loanRows} />
        <View style={{ height: 80 }} />
      </Screen>
      <GlobalCreateFab />
    </>
  );
}

// ── Pillar sections (new engine view) ──────────────────────────────────────

type PillarsSectionsProps = {
  data: ReturnType<typeof usePlanificacionData>;
};

function PillarsSections({ data }: PillarsSectionsProps) {
  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 16 }}>
      <SectionTitle title={t("finance.goals_title")} />
      <GoalSection pillar="savings" rows={data.goalsByPillar.savings} />
      <GoalSection pillar="investment" rows={data.goalsByPillar.investment} />

      <SectionTitle title={t("finance.budget_rules_title")} style={{ marginTop: 24 }} />
      <RuleSection pillar="income" rows={data.rulesByPillar.income} />
      <RuleSection pillar="expense" rows={data.rulesByPillar.expense} />
      <RuleSection pillar="savings" rows={data.rulesByPillar.savings} />
      <RuleSection pillar="investment" rows={data.rulesByPillar.investment} />
    </View>
  );
}

function SectionTitle({
  title,
  style,
}: {
  title: string;
  style?: object;
}) {
  return (
    <Caption
      color="subtext"
      style={[{ letterSpacing: 1, marginBottom: 8 }, style]}
    >
      {title.toUpperCase()}
    </Caption>
  );
}

function GoalSection({
  pillar,
  rows,
}: {
  pillar: "savings" | "investment";
  rows: PlanificacionGoalRow[];
}) {
  if (rows.length === 0) return null;
  return (
    <View style={{ marginBottom: 12 }}>
      <View style={styles.pillarLabelRow}>
        <View
          style={[
            styles.pillarDot,
            { backgroundColor: pillar === "savings" ? "#3B82F6" : "#F59E0B" },
          ]}
        />
        <Body style={styles.pillarLabel}>
          {pillar === "savings"
            ? t("finance.budget_savings")
            : t("finance.budget_investments")}
        </Body>
      </View>
      {rows.map((g) => (
        <GoalRowItem key={g.goalId} goal={g} />
      ))}
    </View>
  );
}

function GoalRowItem({ goal }: { goal: PlanificacionGoalRow }) {
  const { colors } = useTheme();
  return (
    <ThemedCard style={styles.row} contentStyle={styles.rowContent}>
      <View style={styles.rowTop}>
        <View style={{ flex: 1 }}>
          <Body style={styles.rowName}>{goal.name}</Body>
          <Caption color="subtext" style={styles.rowSubtitle}>
            {goal.monthsUntilTarget !== undefined && goal.monthsUntilTarget > 0
              ? `${goal.monthsUntilTarget}m`
              : "—"}
            {goal.goalStatus ? ` · ${statusLabel(goal.goalStatus)}` : ""}
          </Caption>
        </View>
        <View style={styles.rowAmounts}>
          <Body style={[styles.rowValue, { color: colors.text }]}>
            {formatFinanceAmount(goal.currentValue)}
          </Body>
          <Caption color="subtext">
            {t("finance.goals_remaining")} {formatFinanceAmount(goal.remainingValue)}
          </Caption>
        </View>
      </View>
      <ProgressBar ratio={goal.percentComplete / 100} />
      <Caption color="subtext" style={styles.rowMeta}>
        {t("finance.goals_saved")} {formatFinanceAmount(goal.currentValue)} /{" "}
        {formatFinanceAmount(goal.targetAmount)}
        {goal.plannedMonthly > 0
          ? ` · ${formatFinanceAmount(goal.plannedMonthly)}/${t("finance.month")}`
          : ""}
      </Caption>
    </ThemedCard>
  );
}

function statusLabel(s: "on_track" | "behind" | "ahead"): string {
  return t(`finance.goal_status_${s === "on_track" ? "on_track" : s}`);
}

function RuleSection({
  pillar,
  rows,
}: {
  pillar: "income" | "expense" | "savings" | "investment";
  rows: PlanificacionRuleRow[];
}) {
  if (rows.length === 0) return null;
  return (
    <View style={{ marginBottom: 12 }}>
      <View style={styles.pillarLabelRow}>
        <View
          style={[
            styles.pillarDot,
            {
              backgroundColor:
                pillar === "income"
                  ? "#22C55E"
                  : pillar === "expense"
                  ? "#EF4444"
                  : pillar === "savings"
                  ? "#3B82F6"
                  : "#F59E0B",
            },
          ]}
        />
        <Body style={styles.pillarLabel}>
          {pillar === "income"
            ? t("finance.income")
            : pillar === "expense"
            ? t("finance.expense")
            : pillar === "savings"
            ? t("finance.budget_savings")
            : t("finance.budget_investments")}
        </Body>
      </View>
      {rows.map((r) => (
        <RuleRowItem key={r.ruleId} rule={r} />
      ))}
    </View>
  );
}

function RuleRowItem({ rule }: { rule: PlanificacionRuleRow }) {
  return (
    <ThemedCard style={styles.row} contentStyle={styles.rowContent}>
      <View style={styles.rowTop}>
        <View style={{ flex: 1 }}>
          <Body style={styles.rowName}>
            {rule.kind === "fixed"
              ? t("finance.budget_rules_add_fixed")
              : t("finance.create_type_goal")}
          </Body>
          <Caption color="subtext" style={styles.rowSubtitle}>
            {rule.kind === "fixed" && rule.amount !== undefined
              ? `${formatFinanceAmount(rule.amount)} · ${
                  rule.frequency ? t(`finance.frequency_${rule.frequency}`) : ""
                }`
              : rule.kind === "goal"
              ? t("finance.create_type_goal_hint")
              : ""}
          </Caption>
        </View>
        <View style={styles.rowAmounts}>
          <Body
            style={[
              styles.rowValue,
              {
                color: rule.isActive ? "#22C55E" : "#9CA3AF",
              },
            ]}
          >
            {rule.isActive ? "●" : "○"}
          </Body>
          <Caption color="subtext">
            {rule.isActive ? t("common.create") : t("common.cancel")}
          </Caption>
        </View>
      </View>
    </ThemedCard>
  );
}

function ProgressBar({ ratio }: { ratio: number }) {
  const { colors } = useTheme();
  const clamped = Math.min(Math.max(ratio, 0), 1);
  return (
    <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
      <View
        style={[
          styles.progressFill,
          { width: `${Math.round(clamped * 100)}%`, backgroundColor: colors.primary },
        ]}
      />
    </View>
  );
}

// ── Recurring + Loans sections (legacy, kept for now) ────────────────────

type RecurringSectionProps = {
  recurring: readonly {
    recurringId: string;
    name: string;
    amount: number;
    kind: string;
    frequency: string;
  }[];
};

function RecurringSection({ recurring }: RecurringSectionProps) {
  return (
    <View style={{ paddingHorizontal: 12, marginTop: 24 }}>
      <SectionTitle title={t("finance.recurring")} />
      {recurring.length === 0 ? (
        <EmptyState title={t("finance.no_recurring")} />
      ) : (
        recurring.map((r) => (
          <ThemedCard key={r.recurringId} style={styles.row} contentStyle={styles.rowContent}>
            <Body style={styles.rowName}>{r.name}</Body>
            <Caption color="subtext">
              {formatFinanceAmount(r.amount)} · {t(`finance.frequency_${r.frequency}`)}
            </Caption>
          </ThemedCard>
        ))
      )}
    </View>
  );
}

type LoansSectionProps = {
  loans: readonly { loanId: string; name: string; remainingPrincipal: number }[];
};

function LoansSection({ loans }: LoansSectionProps) {
  return (
    <View style={{ paddingHorizontal: 12, marginTop: 24 }}>
      <SectionTitle title={t("finance.loans")} />
      {loans.length === 0 ? (
        <EmptyState title={t("finance.no_loans")} />
      ) : (
        loans.map((l) => (
          <ThemedCard key={l.loanId} style={styles.row} contentStyle={styles.rowContent}>
            <Body style={styles.rowName}>{l.name}</Body>
            <Caption color="subtext">{formatFinanceAmount(l.remainingPrincipal)}</Caption>
          </ThemedCard>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pillarLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 6,
  },
  pillarDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  pillarLabel: {
    fontWeight: "700",
    fontSize: 13,
    letterSpacing: 1,
  },
  row: {
    marginBottom: 8,
  },
  rowContent: {
    padding: 12,
    gap: 6,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  rowName: {
    fontWeight: "600",
  },
  rowSubtitle: {
    marginTop: 2,
  },
  rowAmounts: {
    alignItems: "flex-end",
  },
  rowValue: {
    fontWeight: "700",
  },
  rowMeta: {
    marginTop: 4,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 3,
  },
});
