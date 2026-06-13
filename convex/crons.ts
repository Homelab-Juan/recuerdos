import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.daily(
  "autoRecurringTransactions",
  { hourUTC: 5, minuteUTC: 0 },
  internal.finance.autoRecurring.processRecurringDueDates,
  {},
);

export default crons;
