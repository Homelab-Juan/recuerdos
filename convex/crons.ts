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

// Safety net for credit-card billing cycles: catches any cycle the
// per-cycle scheduler.runAt missed (e.g. Convex deploy in flight at
// the close instant). Runs daily at 06:00 UTC, after the auto-
// recurring cron. Closes any open cycle whose closeAtMs is more than
// 5 minutes in the past.
crons.daily(
  "billingCycleSafetyNet",
  { hourUTC: 6, minuteUTC: 0 },
  internal.finance.cycleClose.closeAllOverdueCycles,
  {},
);

export default crons;
