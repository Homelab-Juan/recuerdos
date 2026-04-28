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
import type * as calendar from "../calendar.js";
import type * as finance from "../finance.js";
import type * as finance_proration from "../finance/proration.js";
import type * as finance_scope from "../finance/scope.js";
import type * as financeGoals from "../financeGoals.js";
import type * as financeGoalsMigration from "../financeGoalsMigration.js";
import type * as health from "../health.js";
import type * as health_dayUtils from "../health/dayUtils.js";
import type * as http from "../http.js";
import type * as publicIngestion from "../publicIngestion.js";
import type * as routines from "../routines.js";
import type * as shared_dateUtils from "../shared/dateUtils.js";
import type * as shared_workoutData from "../shared/workoutData.js";
import type * as tasks from "../tasks.js";
import type * as users from "../users.js";
import type * as workoutLogs from "../workoutLogs.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  authHelpers: typeof authHelpers;
  calendar: typeof calendar;
  finance: typeof finance;
  "finance/proration": typeof finance_proration;
  "finance/scope": typeof finance_scope;
  financeGoals: typeof financeGoals;
  financeGoalsMigration: typeof financeGoalsMigration;
  health: typeof health;
  "health/dayUtils": typeof health_dayUtils;
  http: typeof http;
  publicIngestion: typeof publicIngestion;
  routines: typeof routines;
  "shared/dateUtils": typeof shared_dateUtils;
  "shared/workoutData": typeof shared_workoutData;
  tasks: typeof tasks;
  users: typeof users;
  workoutLogs: typeof workoutLogs;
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

export declare const components: {};
