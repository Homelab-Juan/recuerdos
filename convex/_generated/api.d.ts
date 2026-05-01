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
import type * as finance_accounts from "../finance/accounts.js";
import type * as finance_proration from "../finance/proration.js";
import type * as finance_scope from "../finance/scope.js";
import type * as financeGoals from "../financeGoals.js";
import type * as health from "../health.js";
import type * as health_dayUtils from "../health/dayUtils.js";
import type * as health_weight from "../health/weight.js";
import type * as http from "../http.js";
import type * as publicIngestion from "../publicIngestion.js";
import type * as routines from "../routines.js";
import type * as shared_dateUtils from "../shared/dateUtils.js";
import type * as shared_workoutData from "../shared/workoutData.js";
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
  "finance/accounts": typeof finance_accounts;
  "finance/proration": typeof finance_proration;
  "finance/scope": typeof finance_scope;
  financeGoals: typeof financeGoals;
  health: typeof health;
  "health/dayUtils": typeof health_dayUtils;
  "health/weight": typeof health_weight;
  http: typeof http;
  publicIngestion: typeof publicIngestion;
  routines: typeof routines;
  "shared/dateUtils": typeof shared_dateUtils;
  "shared/workoutData": typeof shared_workoutData;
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
