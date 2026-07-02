/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as auth from "../auth.js";
import type * as authHelpers from "../authHelpers.js";
import type * as crons from "../crons.js";
import type * as finance__deleteDuplicateRule from "../finance/_deleteDuplicateRule.js";
import type * as finance_accounts from "../finance/accounts.js";
import type * as finance_autoRecurring from "../finance/autoRecurring.js";
import type * as finance_billingCycles from "../finance/billingCycles.js";
import type * as finance_billingCyclesQueries from "../finance/billingCyclesQueries.js";
import type * as finance_budgetEngine from "../finance/budgetEngine.js";
import type * as finance_budgetRules from "../finance/budgetRules.js";
import type * as finance_budgetTree from "../finance/budgetTree.js";
import type * as finance_budgets from "../finance/budgets.js";
import type * as finance_categories from "../finance/categories.js";
import type * as finance_createTransaction from "../finance/createTransaction.js";
import type * as finance_creditCardPaymentCategory from "../finance/creditCardPaymentCategory.js";
import type * as finance_cycleAccumulation from "../finance/cycleAccumulation.js";
import type * as finance_cycleClose from "../finance/cycleClose.js";
import type * as finance_cycleOpen from "../finance/cycleOpen.js";
import type * as finance_cyclePlaceholderCategory from "../finance/cyclePlaceholderCategory.js";
import type * as finance_dashboard from "../finance/dashboard.js";
import type * as finance_financeGoals from "../finance/financeGoals.js";
import type * as finance_fixLoanFirstInstallmentBug from "../finance/fixLoanFirstInstallmentBug.js";
import type * as finance_functions from "../finance/functions.js";
import type * as finance_goalMath from "../finance/goalMath.js";
import type * as finance_goals from "../finance/goals.js";
import type * as finance_groups from "../finance/groups.js";
import type * as finance_index from "../finance/index.js";
import type * as finance_listTransactions from "../finance/listTransactions.js";
import type * as finance_loanMath from "../finance/loanMath.js";
import type * as finance_loans from "../finance/loans.js";
import type * as finance_migrateRecurringToBudgetRule from "../finance/migrateRecurringToBudgetRule.js";
import type * as finance_migrateToGoals from "../finance/migrateToGoals.js";
import type * as finance_migrations from "../finance/migrations.js";
import type * as finance_monthKeys from "../finance/monthKeys.js";
import type * as finance_proration from "../finance/proration.js";
import type * as finance_recurring from "../finance/recurring.js";
import type * as finance_savings from "../finance/savings.js";
import type * as finance_scope from "../finance/scope.js";
import type * as finance_shareContract from "../finance/shareContract.js";
import type * as finance_shareTraversal from "../finance/shareTraversal.js";
import type * as finance_sharedVisibility from "../finance/sharedVisibility.js";
import type * as finance_splitExpansion from "../finance/splitExpansion.js";
import type * as finance_splits from "../finance/splits.js";
import type * as finance_stores from "../finance/stores.js";
import type * as finance_summaryTrigger from "../finance/summaryTrigger.js";
import type * as finance_transactionEnhancements from "../finance/transactionEnhancements.js";
import type * as finance_transactionHelpers from "../finance/transactionHelpers.js";
import type * as finance_transactions from "../finance/transactions.js";
import type * as finance_updateTransaction from "../finance/updateTransaction.js";
import type * as finance_validators from "../finance/validators.js";
import type * as finance_visibility from "../finance/visibility.js";
import type * as finance_visibilityCheck from "../finance/visibilityCheck.js";
import type * as finance_visibilityLoader from "../finance/visibilityLoader.js";
import type * as health_calories from "../health/calories.js";
import type * as health_dashboard from "../health/dashboard.js";
import type * as health_eventUtils from "../health/eventUtils.js";
import type * as health_index from "../health/index.js";
import type * as health_internal from "../health/internal.js";
import type * as health_measurements from "../health/measurements.js";
import type * as health_medication from "../health/medication.js";
import type * as health_sideEffects from "../health/sideEffects.js";
import type * as health_steps from "../health/steps.js";
import type * as health_utils from "../health/utils.js";
import type * as health_weight from "../health/weight.js";
import type * as http from "../http.js";
import type * as migrations from "../migrations.js";
import type * as publicIngestion from "../publicIngestion.js";
import type * as shared_constants from "../shared/constants.js";
import type * as shared_dateUtils from "../shared/dateUtils.js";
import type * as shared_monthlyGoalResolver from "../shared/monthlyGoalResolver.js";
import type * as shared_social_contracts from "../shared/social/contracts.js";
import type * as shared_social_friendshipLookups from "../shared/social/friendshipLookups.js";
import type * as shared_social_helpers from "../shared/social/helpers.js";
import type * as shared_social_index from "../shared/social/index.js";
import type * as shared_social_inviteTokens from "../shared/social/inviteTokens.js";
import type * as shared_social_resolver from "../shared/social/resolver.js";
import type * as shared_social_testHelpers from "../shared/social/testHelpers.js";
import type * as shared_social_types from "../shared/social/types.js";
import type * as shared_social_validators from "../shared/social/validators.js";
import type * as shared_trackerUtils from "../shared/trackerUtils.js";
import type * as shared_workoutData from "../shared/workoutData.js";
import type * as social_friendRequests from "../social/friendRequests.js";
import type * as social_friendships from "../social/friendships.js";
import type * as social_grantLookups from "../social/grantLookups.js";
import type * as social_grants from "../social/grants.js";
import type * as social_groups from "../social/groups.js";
import type * as social_revocations from "../social/revocations.js";
import type * as tests_testBudgetHelpers from "../tests/testBudgetHelpers.js";
import type * as users from "../users.js";
import type * as workout_calendar from "../workout/calendar.js";
import type * as workout_helpers from "../workout/helpers.js";
import type * as workout_index from "../workout/index.js";
import type * as workout_routines from "../workout/routines.js";
import type * as workout_shareContract from "../workout/shareContract.js";
import type * as workout_workoutLogs from "../workout/workoutLogs.js";
import type * as workout_workouts from "../workout/workouts.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  authHelpers: typeof authHelpers;
  crons: typeof crons;
  "finance/_deleteDuplicateRule": typeof finance__deleteDuplicateRule;
  "finance/accounts": typeof finance_accounts;
  "finance/autoRecurring": typeof finance_autoRecurring;
  "finance/billingCycles": typeof finance_billingCycles;
  "finance/billingCyclesQueries": typeof finance_billingCyclesQueries;
  "finance/budgetEngine": typeof finance_budgetEngine;
  "finance/budgetRules": typeof finance_budgetRules;
  "finance/budgetTree": typeof finance_budgetTree;
  "finance/budgets": typeof finance_budgets;
  "finance/categories": typeof finance_categories;
  "finance/createTransaction": typeof finance_createTransaction;
  "finance/creditCardPaymentCategory": typeof finance_creditCardPaymentCategory;
  "finance/cycleAccumulation": typeof finance_cycleAccumulation;
  "finance/cycleClose": typeof finance_cycleClose;
  "finance/cycleOpen": typeof finance_cycleOpen;
  "finance/cyclePlaceholderCategory": typeof finance_cyclePlaceholderCategory;
  "finance/dashboard": typeof finance_dashboard;
  "finance/financeGoals": typeof finance_financeGoals;
  "finance/fixLoanFirstInstallmentBug": typeof finance_fixLoanFirstInstallmentBug;
  "finance/functions": typeof finance_functions;
  "finance/goalMath": typeof finance_goalMath;
  "finance/goals": typeof finance_goals;
  "finance/groups": typeof finance_groups;
  "finance/index": typeof finance_index;
  "finance/listTransactions": typeof finance_listTransactions;
  "finance/loanMath": typeof finance_loanMath;
  "finance/loans": typeof finance_loans;
  "finance/migrateRecurringToBudgetRule": typeof finance_migrateRecurringToBudgetRule;
  "finance/migrateToGoals": typeof finance_migrateToGoals;
  "finance/migrations": typeof finance_migrations;
  "finance/monthKeys": typeof finance_monthKeys;
  "finance/proration": typeof finance_proration;
  "finance/recurring": typeof finance_recurring;
  "finance/savings": typeof finance_savings;
  "finance/scope": typeof finance_scope;
  "finance/shareContract": typeof finance_shareContract;
  "finance/shareTraversal": typeof finance_shareTraversal;
  "finance/sharedVisibility": typeof finance_sharedVisibility;
  "finance/splitExpansion": typeof finance_splitExpansion;
  "finance/splits": typeof finance_splits;
  "finance/stores": typeof finance_stores;
  "finance/summaryTrigger": typeof finance_summaryTrigger;
  "finance/transactionEnhancements": typeof finance_transactionEnhancements;
  "finance/transactionHelpers": typeof finance_transactionHelpers;
  "finance/transactions": typeof finance_transactions;
  "finance/updateTransaction": typeof finance_updateTransaction;
  "finance/validators": typeof finance_validators;
  "finance/visibility": typeof finance_visibility;
  "finance/visibilityCheck": typeof finance_visibilityCheck;
  "finance/visibilityLoader": typeof finance_visibilityLoader;
  "health/calories": typeof health_calories;
  "health/dashboard": typeof health_dashboard;
  "health/eventUtils": typeof health_eventUtils;
  "health/index": typeof health_index;
  "health/internal": typeof health_internal;
  "health/measurements": typeof health_measurements;
  "health/medication": typeof health_medication;
  "health/sideEffects": typeof health_sideEffects;
  "health/steps": typeof health_steps;
  "health/utils": typeof health_utils;
  "health/weight": typeof health_weight;
  http: typeof http;
  migrations: typeof migrations;
  publicIngestion: typeof publicIngestion;
  "shared/constants": typeof shared_constants;
  "shared/dateUtils": typeof shared_dateUtils;
  "shared/monthlyGoalResolver": typeof shared_monthlyGoalResolver;
  "shared/social/contracts": typeof shared_social_contracts;
  "shared/social/friendshipLookups": typeof shared_social_friendshipLookups;
  "shared/social/helpers": typeof shared_social_helpers;
  "shared/social/index": typeof shared_social_index;
  "shared/social/inviteTokens": typeof shared_social_inviteTokens;
  "shared/social/resolver": typeof shared_social_resolver;
  "shared/social/testHelpers": typeof shared_social_testHelpers;
  "shared/social/types": typeof shared_social_types;
  "shared/social/validators": typeof shared_social_validators;
  "shared/trackerUtils": typeof shared_trackerUtils;
  "shared/workoutData": typeof shared_workoutData;
  "social/friendRequests": typeof social_friendRequests;
  "social/friendships": typeof social_friendships;
  "social/grantLookups": typeof social_grantLookups;
  "social/grants": typeof social_grants;
  "social/groups": typeof social_groups;
  "social/revocations": typeof social_revocations;
  "tests/testBudgetHelpers": typeof tests_testBudgetHelpers;
  users: typeof users;
  "workout/calendar": typeof workout_calendar;
  "workout/helpers": typeof workout_helpers;
  "workout/index": typeof workout_index;
  "workout/routines": typeof workout_routines;
  "workout/shareContract": typeof workout_shareContract;
  "workout/workoutLogs": typeof workout_workoutLogs;
  "workout/workouts": typeof workout_workouts;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  migrations: import("@convex-dev/migrations/_generated/component.js").ComponentApi<"migrations">;
};
