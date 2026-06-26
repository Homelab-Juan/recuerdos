/**
 * Derives active months for each existing recurring and prints a table.
 * Run with: npx tsx scripts/recurringActiveMonths.ts
 */

import { deriveActiveMonths, type RecurringCadence } from '../domains/finance/utils/deriveActiveMonths';

// All existing finance_recurring rows (from the database exploration).
const recurrings = [
  {
    id: 'px7fp6q7srsnpbgh5br9crct0x89acr7',
    name: 'Nomina',
    categoryId: 'n57cxcv1ne64xtt8pgnvdcs3vd89bf7c',
    categoryName: 'Nomina',
    amount: 3000,
    kind: 'income' as const,
    frequency: 'monthly' as const,
    dayOfMonth: 28,
    interval: undefined,
    monthOfYear: undefined,
    createdAt: 1782374018520,
    loanId: undefined,
  },
  {
    id: 'px74as06scrr6njfvmjswszsxh89baba',
    name: 'Prestamo coche',
    categoryId: 'n575qjtpk93t4c3zvatvp314pn89be8h',
    categoryName: 'Prestamo coche',
    amount: 232.11,
    kind: 'expense' as const,
    frequency: 'monthly' as const,
    dayOfMonth: 0,
    interval: undefined,
    monthOfYear: undefined,
    createdAt: 1782374902694,
    loanId: 'n9779g5wjere6228krxccdb35989b8xc',
  },
] as const;

console.log('\n=== Recurring Active Months Derivation ===\n');

const rows = recurrings.map((r) => {
  const cadence: RecurringCadence = {
    frequency: r.frequency,
    monthOfYear: r.monthOfYear,
    interval: r.interval,
    createdAt: r.createdAt,
  };
  const activeMonths = deriveActiveMonths(cadence);
  const monthNames = activeMonths.map((m) => {
    const names = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return names[m];
  });

  return {
    recurringId: r.id,
    name: r.name,
    category: r.categoryName,
    amount: r.amount,
    frequency: r.frequency,
    dayOfMonth: r.dayOfMonth,
    interval: r.interval,
    monthOfYear: r.monthOfYear,
    activeMonths: monthNames.join(', '),
    activeMonthsRaw: activeMonths,
    loanId: r.loanId ? `loan:${r.loanId}` : null,
  };
});

// Print table
const header = 'ID'.padEnd(18) + 'Name'.padEnd(20) + 'Category'.padEnd(20) + 'Amount'.padEnd(12) + 'Frequency'.padEnd(16) + 'Active Months';
console.log(header);
console.log('-'.repeat(header.length));

for (const row of rows) {
  const line = row.recurringId.padEnd(18)
    + row.name.padEnd(20)
    + row.category.padEnd(20)
    + String(row.amount).padEnd(12)
    + row.frequency.padEnd(16)
    + row.activeMonths;
  console.log(line);
}

console.log('\n=== Full Detail ===\n');
for (const row of rows) {
  console.log(`Recurring ID: ${row.recurringId}`);
  console.log(`  Name:           ${row.name}`);
  console.log(`  Category:       ${row.category}`);
  console.log(`  Amount:         ${row.amount}`);
  console.log(`  Frequency:      ${row.frequency}`);
  console.log(`  Active months:  [${row.activeMonthsRaw.join(', ')}]`);
  if (row.loanId) console.log(`  Loan:           ${row.loanId}`);
  console.log();
}
