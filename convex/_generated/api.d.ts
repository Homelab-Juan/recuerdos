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
import type * as finance_access from "../finance/access.js";
import type * as finance_accounts from "../finance/accounts.js";
import type * as finance_autoRecurring from "../finance/autoRecurring.js";
import type * as finance_billingCycles from "../finance/billingCycles.js";
import type * as finance_budgetMath from "../finance/budgetMath.js";
import type * as finance_budgetRules from "../finance/budgetRules.js";
import type * as finance_budgetTree from "../finance/budgetTree.js";
import type * as finance_categories from "../finance/categories.js";
import type * as finance_createTransaction from "../finance/createTransaction.js";
import type * as finance_creditCardPaymentCategory from "../finance/creditCardPaymentCategory.js";
import type * as finance_cycleAccumulation from "../finance/cycleAccumulation.js";
import type * as finance_cycleClose from "../finance/cycleClose.js";
import type * as finance_cycleOpen from "../finance/cycleOpen.js";
import type * as finance_cyclePlaceholderCategory from "../finance/cyclePlaceholderCategory.js";
import type * as finance_cycleRepair from "../finance/cycleRepair.js";
import type * as finance_functions from "../finance/functions.js";
import type * as finance_goalMath from "../finance/goalMath.js";
import type * as finance_grants from "../finance/grants.js";
import type * as finance_index from "../finance/index.js";
import type * as finance_loanMath from "../finance/loanMath.js";
import type * as finance_loans from "../finance/loans.js";
import type * as finance_migrateToGoals from "../finance/migrateToGoals.js";
import type * as finance_migrations from "../finance/migrations.js";
import type * as finance_monthKeys from "../finance/monthKeys.js";
import type * as finance_proration from "../finance/proration.js";
import type * as finance_recurring from "../finance/recurring.js";
import type * as finance_savings from "../finance/savings.js";
import type * as finance_scope from "../finance/scope.js";
import type * as finance_sharedAccess from "../finance/sharedAccess.js";
import type * as finance_sharedSnapshotRoot from "../finance/sharedSnapshotRoot.js";
import type * as finance_splitExpansion from "../finance/splitExpansion.js";
import type * as finance_splits from "../finance/splits.js";
import type * as finance_summaryTrigger from "../finance/summaryTrigger.js";
import type * as finance_transactionHelpers from "../finance/transactionHelpers.js";
import type * as finance_transactions from "../finance/transactions.js";
import type * as finance_updateTransaction from "../finance/updateTransaction.js";
import type * as finance_validators from "../finance/validators.js";
import type * as finance_visibilityLoader from "../finance/visibilityLoader.js";
import type * as http from "../http.js";
import type * as migrations from "../migrations.js";
import type * as publicIngestion from "../publicIngestion.js";
import type * as shared_constants from "../shared/constants.js";
import type * as shared_dateUtils from "../shared/dateUtils.js";
import type * as shared_log from "../shared/log.js";
import type * as shared_paginate from "../shared/paginate.js";
import type * as shared_sharing_grants from "../shared/sharing/grants.js";
import type * as shared_sharing_index from "../shared/sharing/index.js";
import type * as shared_social_friendshipLookups from "../shared/social/friendshipLookups.js";
import type * as shared_social_helpers from "../shared/social/helpers.js";
import type * as shared_social_index from "../shared/social/index.js";
import type * as shared_social_types from "../shared/social/types.js";
import type * as shared_social_validators from "../shared/social/validators.js";
import type * as shared_trackerUtils from "../shared/trackerUtils.js";
import type * as shared_workoutData from "../shared/workoutData.js";
import type * as social_friendRequests from "../social/friendRequests.js";
import type * as social_friendships from "../social/friendships.js";
import type * as sync_applyChanges from "../sync/applyChanges.js";
import type * as sync_detectDuplicates from "../sync/detectDuplicates.js";
import type * as sync_fkRemap from "../sync/fkRemap.js";
import type * as sync_getChangesSince from "../sync/getChangesSince.js";
import type * as sync_grants from "../sync/grants.js";
import type * as sync_index from "../sync/index.js";
import type * as sync_strategies from "../sync/strategies.js";
import type * as sync_transactionMaintenance from "../sync/transactionMaintenance.js";
import type * as sync_watermark from "../sync/watermark.js";
import type * as tests_testBudgetHelpers from "../tests/testBudgetHelpers.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  authHelpers: typeof authHelpers;
  crons: typeof crons;
  "finance/access": typeof finance_access;
  "finance/accounts": typeof finance_accounts;
  "finance/autoRecurring": typeof finance_autoRecurring;
  "finance/billingCycles": typeof finance_billingCycles;
  "finance/budgetMath": typeof finance_budgetMath;
  "finance/budgetRules": typeof finance_budgetRules;
  "finance/budgetTree": typeof finance_budgetTree;
  "finance/categories": typeof finance_categories;
  "finance/createTransaction": typeof finance_createTransaction;
  "finance/creditCardPaymentCategory": typeof finance_creditCardPaymentCategory;
  "finance/cycleAccumulation": typeof finance_cycleAccumulation;
  "finance/cycleClose": typeof finance_cycleClose;
  "finance/cycleOpen": typeof finance_cycleOpen;
  "finance/cyclePlaceholderCategory": typeof finance_cyclePlaceholderCategory;
  "finance/cycleRepair": typeof finance_cycleRepair;
  "finance/functions": typeof finance_functions;
  "finance/goalMath": typeof finance_goalMath;
  "finance/grants": typeof finance_grants;
  "finance/index": typeof finance_index;
  "finance/loanMath": typeof finance_loanMath;
  "finance/loans": typeof finance_loans;
  "finance/migrateToGoals": typeof finance_migrateToGoals;
  "finance/migrations": typeof finance_migrations;
  "finance/monthKeys": typeof finance_monthKeys;
  "finance/proration": typeof finance_proration;
  "finance/recurring": typeof finance_recurring;
  "finance/savings": typeof finance_savings;
  "finance/scope": typeof finance_scope;
  "finance/sharedAccess": typeof finance_sharedAccess;
  "finance/sharedSnapshotRoot": typeof finance_sharedSnapshotRoot;
  "finance/splitExpansion": typeof finance_splitExpansion;
  "finance/splits": typeof finance_splits;
  "finance/summaryTrigger": typeof finance_summaryTrigger;
  "finance/transactionHelpers": typeof finance_transactionHelpers;
  "finance/transactions": typeof finance_transactions;
  "finance/updateTransaction": typeof finance_updateTransaction;
  "finance/validators": typeof finance_validators;
  "finance/visibilityLoader": typeof finance_visibilityLoader;
  http: typeof http;
  migrations: typeof migrations;
  publicIngestion: typeof publicIngestion;
  "shared/constants": typeof shared_constants;
  "shared/dateUtils": typeof shared_dateUtils;
  "shared/log": typeof shared_log;
  "shared/paginate": typeof shared_paginate;
  "shared/sharing/grants": typeof shared_sharing_grants;
  "shared/sharing/index": typeof shared_sharing_index;
  "shared/social/friendshipLookups": typeof shared_social_friendshipLookups;
  "shared/social/helpers": typeof shared_social_helpers;
  "shared/social/index": typeof shared_social_index;
  "shared/social/types": typeof shared_social_types;
  "shared/social/validators": typeof shared_social_validators;
  "shared/trackerUtils": typeof shared_trackerUtils;
  "shared/workoutData": typeof shared_workoutData;
  "social/friendRequests": typeof social_friendRequests;
  "social/friendships": typeof social_friendships;
  "sync/applyChanges": typeof sync_applyChanges;
  "sync/detectDuplicates": typeof sync_detectDuplicates;
  "sync/fkRemap": typeof sync_fkRemap;
  "sync/getChangesSince": typeof sync_getChangesSince;
  "sync/grants": typeof sync_grants;
  "sync/index": typeof sync_index;
  "sync/strategies": typeof sync_strategies;
  "sync/transactionMaintenance": typeof sync_transactionMaintenance;
  "sync/watermark": typeof sync_watermark;
  "tests/testBudgetHelpers": typeof tests_testBudgetHelpers;
  users: typeof users;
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
