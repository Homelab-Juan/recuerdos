import { __testOnly_calculateYearlyProratedMonthlyAmount } from "../finance";

function assertClose(actual: number, expected: number, epsilon = 1e-9): void {
  if (Math.abs(actual - expected) > epsilon) {
    throw new Error(`Expected ${expected} but got ${actual}`);
  }
}

// March -> June inclusive has 4 active months.
const marchToJune = __testOnly_calculateYearlyProratedMonthlyAmount({
  amount: 1200,
  startDate: "2025-03-10",
  endDate: "2025-06-30",
});
assertClose(marchToJune, 300);

// Single-month yearly plan range should still divide by 1.
const oneMonth = __testOnly_calculateYearlyProratedMonthlyAmount({
  amount: 500,
  startDate: "2025-09-01",
  endDate: "2025-09-30",
});
assertClose(oneMonth, 500);
