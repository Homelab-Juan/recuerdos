import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.daily(
  "autoRecurringTransactions",
  { hourUTC: 5, minuteUTC: 0 },
  internal.finance.autoRecurring.processRecurringDueDates,
  {},
);

crons.daily(
  "loanRateReviewReminders",
  { hourUTC: 5, minuteUTC: 30 },
  internal.finance.loans.seedRateReviewNotifications,
  {},
);

export default crons;
