import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { action, internalQuery, mutation } from "../_generated/server";
import { requireAuth } from "../authHelpers";

const TABLE_MAP = {
  finance_transactions: "finance_transactions",
  finance_accounts: "finance_accounts",
  finance_categories: "finance_categories",
  fitness_routines: "fitness_routines",
  fitness_exercises: "fitness_exercises",
  fitness_calendar_assignments: "fitness_calendar_assignments",
  fitness_workout_logs: "fitness_workout_logs",
  fitness_exercise_notes: "fitness_exercise_notes",
  fitness_workouts: "fitness_workouts",
  health_trackers: "health_trackers",
  health_events: "health_events",
  health_tracker_items: "health_tracker_items",
  finance_stores: "finance_stores",
  finance_recurring: "finance_recurring",
  finance_loans: "finance_loans",
  finance_loan_rate_periods: "finance_loan_rate_periods",
  finance_loan_amortization_events: "finance_loan_amortization_events",
  finance_budgets: "finance_budgets",
  finance_budget_rules: "finance_budget_rules",
  finance_goals: "finance_goals",
  finance_savings: "finance_savings",
  finance_monthly_summaries: "finance_monthly_summaries",
} as const;

type TableName = keyof typeof TABLE_MAP;

const TABLES: TableName[] = [
  "finance_transactions",
  "finance_accounts",
  "finance_categories",
  "fitness_routines",
  "fitness_exercises",
  "fitness_calendar_assignments",
  "fitness_workout_logs",
  "fitness_exercise_notes",
  "fitness_workouts",
  "health_trackers",
  "health_events",
  "health_tracker_items",
  "finance_stores",
  "finance_recurring",
  "finance_loans",
  "finance_loan_rate_periods",
  "finance_loan_amortization_events",
  "finance_budgets",
  "finance_budget_rules",
  "finance_goals",
  "finance_savings",
  "finance_monthly_summaries",
];

const syncChangeValidator = v.object({
  tableName: v.string(),
  recordId: v.string(),
  operation: v.union(
    v.literal("insert"),
    v.literal("update"),
    v.literal("delete"),
  ),
  payload: v.any(),
  clientId: v.string(),
  clientTimestamp: v.number(),
});

export const applyChanges = mutation({
  args: {
    changes: v.array(syncChangeValidator),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const accepted: string[] = [];
    const rejected: string[] = [];

    for (const change of args.changes) {
      const { tableName, recordId, operation, payload } = change;

      if (!(tableName in TABLE_MAP)) {
        rejected.push(recordId);
        continue;
      }

      try {
        switch (tableName as TableName) {
          case "finance_transactions": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("finance_transactions", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
              );
            }
            break;
          }
          case "finance_accounts": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("finance_accounts", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
              );
            }
            break;
          }
          case "finance_categories": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("finance_categories", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_categories",
                recordId as Id<"finance_categories">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "finance_categories",
                recordId as Id<"finance_categories">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "finance_categories",
                recordId as Id<"finance_categories">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "finance_categories",
                recordId as Id<"finance_categories">,
              );
            }
            break;
          }
          case "fitness_routines": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("fitness_routines", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_routines",
                recordId as Id<"fitness_routines">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "fitness_routines",
                recordId as Id<"fitness_routines">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_routines",
                recordId as Id<"fitness_routines">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "fitness_routines",
                recordId as Id<"fitness_routines">,
              );
            }
            break;
          }
          case "fitness_exercises": {
            if (operation === "insert") {
              const routine = await ctx.db.get(
                "fitness_routines",
                payload.routineId as Id<"fitness_routines">,
              );
              if (!routine || routine.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("fitness_exercises", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_exercises",
                recordId as Id<"fitness_exercises">,
              );
              const routine = doc
                ? await ctx.db.get(
                    "fitness_routines",
                    doc.routineId as Id<"fitness_routines">,
                  )
                : null;
              if (!doc || !routine || routine.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "fitness_exercises",
                recordId as Id<"fitness_exercises">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_exercises",
                recordId as Id<"fitness_exercises">,
              );
              const routine = doc
                ? await ctx.db.get(
                    "fitness_routines",
                    doc.routineId as Id<"fitness_routines">,
                  )
                : null;
              if (!doc || !routine || routine.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "fitness_exercises",
                recordId as Id<"fitness_exercises">,
              );
            }
            break;
          }
          case "fitness_calendar_assignments": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("fitness_calendar_assignments", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_calendar_assignments",
                recordId as Id<"fitness_calendar_assignments">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "fitness_calendar_assignments",
                recordId as Id<"fitness_calendar_assignments">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_calendar_assignments",
                recordId as Id<"fitness_calendar_assignments">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "fitness_calendar_assignments",
                recordId as Id<"fitness_calendar_assignments">,
              );
            }
            break;
          }
          case "fitness_workout_logs": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("fitness_workout_logs", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_workout_logs",
                recordId as Id<"fitness_workout_logs">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "fitness_workout_logs",
                recordId as Id<"fitness_workout_logs">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_workout_logs",
                recordId as Id<"fitness_workout_logs">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "fitness_workout_logs",
                recordId as Id<"fitness_workout_logs">,
              );
            }
            break;
          }
          case "fitness_exercise_notes": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("fitness_exercise_notes", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_exercise_notes",
                recordId as Id<"fitness_exercise_notes">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "fitness_exercise_notes",
                recordId as Id<"fitness_exercise_notes">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_exercise_notes",
                recordId as Id<"fitness_exercise_notes">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "fitness_exercise_notes",
                recordId as Id<"fitness_exercise_notes">,
              );
            }
            break;
          }
          case "fitness_workouts": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("fitness_workouts", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_workouts",
                recordId as Id<"fitness_workouts">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "fitness_workouts",
                recordId as Id<"fitness_workouts">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_workouts",
                recordId as Id<"fitness_workouts">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
            await ctx.db.delete(
              "fitness_workouts",
              recordId as Id<"fitness_workouts">,
            );
          }
          break;
        }
        case "health_trackers": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("health_trackers", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "health_trackers",
              recordId as Id<"health_trackers">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            const { id: _dropId, convexId: _dropCid, createdAt: _dropCreated, updatedAt: _dropUpdated, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...patchData } = payload as Record<string, unknown>;
            await ctx.db.patch(
              "health_trackers",
              recordId as Id<"health_trackers">,
              patchData,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "health_trackers",
              recordId as Id<"health_trackers">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "health_trackers",
              recordId as Id<"health_trackers">,
            );
          }
          break;
        }
        case "health_events": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("health_events", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "health_events",
              recordId as Id<"health_events">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            const { id: _dropId, convexId: _dropCid, createdAt: _dropCreated, updatedAt: _dropUpdated, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...patchData } = payload as Record<string, unknown>;
            await ctx.db.patch(
              "health_events",
              recordId as Id<"health_events">,
              patchData,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "health_events",
              recordId as Id<"health_events">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "health_events",
              recordId as Id<"health_events">,
            );
          }
          break;
        }
        case "health_tracker_items": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("health_tracker_items", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "health_tracker_items",
              recordId as Id<"health_tracker_items">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            const { id: _dropId, convexId: _dropCid, createdAt: _dropCreated, updatedAt: _dropUpdated, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...patchData } = payload as Record<string, unknown>;
            await ctx.db.patch(
              "health_tracker_items",
              recordId as Id<"health_tracker_items">,
              patchData,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "health_tracker_items",
              recordId as Id<"health_tracker_items">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "health_tracker_items",
              recordId as Id<"health_tracker_items">,
            );
          }
          break;
        }
        case "finance_stores": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("finance_stores", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_stores",
              recordId as Id<"finance_stores">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "finance_stores",
              recordId as Id<"finance_stores">,
              payload,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_stores",
              recordId as Id<"finance_stores">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_stores",
              recordId as Id<"finance_stores">,
            );
          }
          break;
        }
        case "finance_recurring": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("finance_recurring", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_recurring",
              recordId as Id<"finance_recurring">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "finance_recurring",
              recordId as Id<"finance_recurring">,
              payload,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_recurring",
              recordId as Id<"finance_recurring">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_recurring",
              recordId as Id<"finance_recurring">,
            );
          }
          break;
        }
        case "finance_loans": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("finance_loans", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_loans",
              recordId as Id<"finance_loans">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "finance_loans",
              recordId as Id<"finance_loans">,
              payload,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_loans",
              recordId as Id<"finance_loans">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_loans",
              recordId as Id<"finance_loans">,
            );
          }
          break;
        }
        case "finance_loan_rate_periods": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("finance_loan_rate_periods", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_loan_rate_periods",
              recordId as Id<"finance_loan_rate_periods">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "finance_loan_rate_periods",
              recordId as Id<"finance_loan_rate_periods">,
              payload,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_loan_rate_periods",
              recordId as Id<"finance_loan_rate_periods">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_loan_rate_periods",
              recordId as Id<"finance_loan_rate_periods">,
            );
          }
          break;
        }
        case "finance_loan_amortization_events": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("finance_loan_amortization_events", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_loan_amortization_events",
              recordId as Id<"finance_loan_amortization_events">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "finance_loan_amortization_events",
              recordId as Id<"finance_loan_amortization_events">,
              payload,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_loan_amortization_events",
              recordId as Id<"finance_loan_amortization_events">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_loan_amortization_events",
              recordId as Id<"finance_loan_amortization_events">,
            );
          }
          break;
        }
        case "finance_budgets": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("finance_budgets", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_budgets",
              recordId as Id<"finance_budgets">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "finance_budgets",
              recordId as Id<"finance_budgets">,
              payload,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_budgets",
              recordId as Id<"finance_budgets">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_budgets",
              recordId as Id<"finance_budgets">,
            );
          }
          break;
        }
        case "finance_budget_rules": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("finance_budget_rules", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_budget_rules",
              recordId as Id<"finance_budget_rules">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "finance_budget_rules",
              recordId as Id<"finance_budget_rules">,
              payload,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_budget_rules",
              recordId as Id<"finance_budget_rules">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_budget_rules",
              recordId as Id<"finance_budget_rules">,
            );
          }
          break;
        }
        case "finance_goals": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("finance_goals", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_goals",
              recordId as Id<"finance_goals">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "finance_goals",
              recordId as Id<"finance_goals">,
              payload,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_goals",
              recordId as Id<"finance_goals">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_goals",
              recordId as Id<"finance_goals">,
            );
          }
          break;
        }
        case "finance_savings": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.insert("finance_savings", payload);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_savings",
              recordId as Id<"finance_savings">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "finance_savings",
              recordId as Id<"finance_savings">,
              payload,
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_savings",
              recordId as Id<"finance_savings">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_savings",
              recordId as Id<"finance_savings">,
            );
          }
          break;
        }
        // finance_monthly_summaries is computed server-side — client must NOT push
      }

      accepted.push(recordId);
      } catch {
        rejected.push(recordId);
      }
    }

    return { accepted, rejected };
  },
});

// Internal query that owns all ctx.db access. Exposed as a public action so the
// client can call it via ConvexSyncProvider without Convex treating it as a
// reactive subscription (queries are re-executed on every write to any table
// they read, which was 143MB of DB I/O across 23 tables).
export const getChangesSinceImpl = internalQuery({
  args: {
    since: v.number(),
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    const batchSize = args.batchSize ?? 200;
    const now = Date.now();
    const results: Array<{
      tableName: string;
      recordId: string;
      convexId: string;
      payload: Record<string, unknown>;
      serverTimestamp: number;
    }> = [];

    if (!userId) return { results, cursor: null, hasMore: false };

    // Parse cursor: { tableIndex: number; continueCursor: string | null }
    const parsedCursor: { tableIndex: number; continueCursor: string | null } | null =
      args.cursor ? JSON.parse(args.cursor) : null;
    let currentTableIndex = parsedCursor?.tableIndex ?? 0;
    let continueCursor: string | null = parsedCursor?.continueCursor ?? null;

    // Paginate one table at a time. When a table is fully drained, move to the next.
    // Return partial results if a table still has more pages.
    while (currentTableIndex < TABLES.length) {
      const tableName = TABLES[currentTableIndex];
      const table = TABLE_MAP[tableName];

      const page = await ctx.db
        .query(table)
        .filter((q) => q.gt(q.field("_creationTime"), args.since))
        .order("desc")
        .paginate({ numItems: batchSize, cursor: continueCursor ?? null });

      if (tableName === "fitness_exercises") {
        // Exercises don't have userId directly — resolve ownership via parent routine
        const routineIds = [
          ...new Set(page.page.map((d: any) => d.routineId)),
        ] as Id<"fitness_routines">[];
        const routines = new Map(
          (await Promise.all(
            routineIds.map((rid) => ctx.db.get("fitness_routines", rid)),
          )).filter(Boolean).map((r) => [r!._id, r!]),
        );
        for (const doc of page.page) {
          const routine = routines.get((doc as any).routineId as Id<"fitness_routines">);
          if (!routine || routine.userId !== userId) continue;
          results.push({
            tableName,
            recordId: doc._id,
            convexId: doc._id,
            payload: { ...doc, userId: routine.userId },
            serverTimestamp: now,
          });
        }
      } else {
        for (const doc of page.page) {
          if ((doc as any).userId !== userId) continue;
          results.push({
            tableName,
            recordId: doc._id,
            convexId: doc._id,
            payload: { ...doc },
            serverTimestamp: now,
          });
        }
      }

      if (page.isDone) {
        // This table is fully drained — advance to the next table
        currentTableIndex++;
        continueCursor = null;
      } else {
        // This table has more pages — return partial results with a cursor
        const nextCursor = JSON.stringify({
          tableIndex: currentTableIndex,
          continueCursor: page.continueCursor,
        });
        return { results, cursor: nextCursor, hasMore: true };
      }
    }

    return { results, cursor: null, hasMore: false };
  },
});

// Thin action wrapper. Actions are not reactive subscriptions, so this does not
// re-execute on every write. The actual DB work happens in `getChangesSinceImpl`.
export const getChangesSince = action({
  args: {
    since: v.number(),
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    // Local type annotation breaks the same-file circularity between this
    // action's signature and the generated type for `getChangesSinceImpl`.
    // Also explicitly type-checks the assignment so future drift in
    // `getChangesSinceImpl`'s shape surfaces here.
    const result: {
      results: Array<{
        tableName: string;
        recordId: string;
        convexId: string;
        payload: Record<string, unknown>;
        serverTimestamp: number;
      }>;
      cursor: string | null;
      hasMore: boolean;
    } = await ctx.runQuery(internal.sync.index.getChangesSinceImpl, args);
    return result;
  },
});
