// ── Loan amortization math (pure) ────────────────────────────────────────────
//
// This module is the single source of truth for the loan's amortization
// arithmetic. It has zero Convex dependencies and can be unit-tested
// directly with vitest.
//
// ── Mixed-loan tranche switch rule ───────────────────────────────────────────
//
// `mixedFixedMonths` is always counted as a whole number of months from
// `firstInstallmentDayKey`. The switch from the fixed tranche to the
// variable tranche always lands exactly on a paymentDay. The proration
// logic in `proratedFirstInstallment` applies ONLY at the very first
// installment of the loan, never at a tranche transition.
//
// ── Fee semantics ──────────────────────────────────────────────────────────
//
// Amortization fees are recorded as separate finance_transactions
// (kind = "expense", loanAmortizationEventId set, NOT the principal leg).
// `computeInterestBreakdown` deliberately does NOT receive fee
// transactions as input.

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function parseDayKey(dayKey: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
    throw new Error("Fecha invalida");
  }
  const [year, month, day] = dayKey.split("-").map((part) => Number.parseInt(part, 10));
  const date = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (toDayKey(date) !== dayKey) {
    throw new Error("Fecha invalida");
  }
  return date;
}

export function toDayKey(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function dayDiff(fromDayKey: string, toDayKey: string): number {
  const from = parseDayKey(fromDayKey).getTime();
  const to = parseDayKey(toDayKey).getTime();
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

export type WeekendRule = "none" | "next" | "previous";

function nextBusinessDayUtc(date: Date): Date {
  const dow = date.getUTCDay();
  if (dow === 6) return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 2));
  if (dow === 0) return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function previousBusinessDayUtc(date: Date): Date {
  const dow = date.getUTCDay();
  if (dow === 6) return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - 1));
  if (dow === 0) return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - 2));
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** Shift a nominal due date to its business day per the weekend rule. */
export function applyWeekendRule(date: Date, rule?: WeekendRule): Date {
  if (rule === "next") return nextBusinessDayUtc(date);
  if (rule === "previous") return previousBusinessDayUtc(date);
  return date;
}

export type AmortizationStrategy = "reduce_installment" | "reduce_term";
export type RateType = "fixed" | "variable" | "mixed";

export type Tranche = { startDate: string; rate: number };

export type InterestBreakdown = {
  byYear: Record<string, { interest: number; principal: number; installments: number }>;
  totalInterest: number;
  totalPrincipal: number;
  remainingPrincipal: number;
};

export type ExecutedPayment = { dayKey: string; amount: number };

export const RECONCILIATION_TOLERANCE_CENTS = 0.02;

export type ReconciliationWarning = {
  dayKey: string;
  expected: number;
  actual: number;
};

export type MergedPayment = {
  dayKey: string;
  amount: number;
  isReal: boolean;
  expected?: number;
};

export type AmortizationEventInput = {
  dayKey: string;
  amount: number;
  type: "partial" | "full";
};

function lastDayOfMonth(year: number, month1Indexed: number): number {
  return new Date(Date.UTC(year, month1Indexed, 0)).getUTCDate();
}

export function resolvePaymentDay(
  year: number,
  month1Indexed: number,
  paymentDay: number,
): number {
  if (paymentDay === 0) return lastDayOfMonth(year, month1Indexed);
  if (paymentDay < 1 || paymentDay > 31) {
    throw new Error(`paymentDay inválido: ${paymentDay}`);
  }
  return Math.min(paymentDay, lastDayOfMonth(year, month1Indexed));
}

export function nextPaymentDayKeyAfter(
  startDayKey: string,
  paymentDay: number,
  weekendRule?: WeekendRule,
): string {
  const start = parseDayKey(startDayKey);
  // Walk months until the (possibly shifted) due day is strictly after start.
  for (let mOff = 0; mOff < 2; mOff++) {
    const target = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + mOff, 1));
    const day = resolvePaymentDay(
      target.getUTCFullYear(),
      target.getUTCMonth() + 1,
      paymentDay,
    );
    const nominal = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day));
    const shifted = applyWeekendRule(nominal, weekendRule);
    if (toDayKey(shifted) > startDayKey) return toDayKey(shifted);
  }
  const fallback = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 2, 1));
  const fallbackDay = resolvePaymentDay(fallback.getUTCFullYear(), fallback.getUTCMonth() + 1, paymentDay);
  return toDayKey(
    applyWeekendRule(
      new Date(Date.UTC(fallback.getUTCFullYear(), fallback.getUTCMonth(), fallbackDay)),
      weekendRule,
    ),
  );
}

export function isSamePaymentDay(dayKey: string, paymentDay: number, weekendRule?: WeekendRule): boolean {
  const d = parseDayKey(dayKey);
  const day = resolvePaymentDay(d.getUTCFullYear(), d.getUTCMonth() + 1, paymentDay);
  const nominal = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day));
  return toDayKey(applyWeekendRule(nominal, weekendRule)) === dayKey;
}

export function frenchInstallment(
  principal: number,
  annualRate: number,
  termMonths: number,
): number {
  if (!Number.isFinite(principal) || !(principal > 0)) {
    throw new Error("Principal debe ser mayor que cero");
  }
  if (!Number.isFinite(termMonths) || !(termMonths > 0)) {
    throw new Error("Plazo debe ser mayor que cero");
  }
  if (!Number.isFinite(annualRate) || annualRate < 0) {
    throw new Error("Tipo de interés inválido");
  }
  if (annualRate === 0) {
    return principal / termMonths;
  }
  const monthlyRate = annualRate / 100 / 12;
  const factor = Math.pow(1 + monthlyRate, termMonths);
  if (!Number.isFinite(factor) || factor <= 1) {
    throw new Error("Plazo o tipo producen un factor no finito");
  }
  return (principal * monthlyRate * factor) / (factor - 1);
}

export function proratedFirstInstallment(args: {
  principal: number;
  annualRate: number;
  termMonths: number;
  startDate: string;
  paymentDay: number;
  weekendRule?: WeekendRule;
  forceProrating?: boolean;
}): { amount: number; firstInstallmentDayKey: string; regularInstallment: number } {
  const regularInstallment = frenchInstallment(
    args.principal,
    args.annualRate,
    args.termMonths,
  );

  if (!args.forceProrating && isSamePaymentDay(args.startDate, args.paymentDay, args.weekendRule)) {
    return {
      amount: regularInstallment,
      firstInstallmentDayKey: args.startDate,
      regularInstallment,
    };
  }

  const firstInstallmentDayKey = nextPaymentDayKeyAfter(args.startDate, args.paymentDay, args.weekendRule);
  const days = dayDiff(args.startDate, firstInstallmentDayKey);
  if (days <= 0) {
    return {
      amount: regularInstallment,
      firstInstallmentDayKey: args.startDate,
      regularInstallment,
    };
  }
  const interestDays = Math.max(0, days - 1);
  const firstInstallment =
    args.principal * (args.annualRate / 100) * (interestDays / 365);

  return {
    amount: firstInstallment,
    firstInstallmentDayKey,
    regularInstallment,
  };
}

export function resolveFirstInstallment(args: {
  principal: number;
  annualRate: number;
  termMonths: number;
  startDate: string;
  paymentDay: number;
  weekendRule?: WeekendRule;
  override?: number;
  forceProrating?: boolean;
}): { amount: number; firstInstallmentDayKey: string; regularInstallment: number; isOverridden: boolean } {
  const base = proratedFirstInstallment({
    principal: args.principal,
    annualRate: args.annualRate,
    termMonths: args.termMonths,
    startDate: args.startDate,
    paymentDay: args.paymentDay,
    weekendRule: args.weekendRule,
    forceProrating: args.forceProrating,
  });

  if (args.override === undefined) {
    return { ...base, isOverridden: false };
  }
  if (!Number.isFinite(args.override) || args.override <= 0) {
    throw new Error("El importe de la 1ª cuota prorrateada debe ser positivo");
  }
  return {
    amount: args.override,
    firstInstallmentDayKey: base.firstInstallmentDayKey,
    regularInstallment: base.regularInstallment,
    isOverridden: true,
  };
}

export function applyAmortization(args: {
  principal: number;
  annualRate: number;
  termMonths: number;
  amortizationAmount: number;
  strategy: AmortizationStrategy;
}): { newInstallment: number; newTermMonths: number; newPrincipal: number } {
  if (!Number.isFinite(args.principal) || !(args.principal > 0)) {
    throw new Error("Principal debe ser mayor que cero");
  }
  if (!Number.isFinite(args.termMonths) || !(args.termMonths > 0)) {
    throw new Error("Plazo debe ser mayor que cero");
  }
  if (!Number.isFinite(args.amortizationAmount) || !(args.amortizationAmount > 0)) {
    throw new Error("La amortización debe ser mayor que cero");
  }
  if (args.amortizationAmount > args.principal) {
    throw new Error("La amortización no puede superar el capital pendiente");
  }
  if (!Number.isFinite(args.annualRate) || args.annualRate < 0) {
    throw new Error("Tipo de interés inválido");
  }

  const newPrincipal = args.principal - args.amortizationAmount;
  const currentInstallment = frenchInstallment(
    args.principal,
    args.annualRate,
    args.termMonths,
  );

  if (newPrincipal === 0) {
    return {
      newInstallment: 0,
      newTermMonths: 0,
      newPrincipal: 0,
    };
  }

  if (args.strategy === "reduce_installment") {
    const newInstallment = frenchInstallment(
      newPrincipal,
      args.annualRate,
      args.termMonths,
    );
    return {
      newInstallment,
      newTermMonths: args.termMonths,
      newPrincipal,
    };
  }

  let newTermMonths: number;
  if (args.annualRate === 0) {
    newTermMonths = newPrincipal / currentInstallment;
  } else {
    const monthlyRate = args.annualRate / 100 / 12;
    const ratio = currentInstallment / (currentInstallment - newPrincipal * monthlyRate);
    if (ratio <= 1) {
      throw new Error("La amortización es demasiado grande para el plazo restante");
    }
    newTermMonths = Math.log(ratio) / Math.log(1 + monthlyRate);
  }
  return {
    newInstallment: currentInstallment,
    newTermMonths,
    newPrincipal,
  };
}

export function findActiveTranche<T extends { startDate: string }>(
  tranches: readonly T[],
  dayKey: string,
): T | undefined {
  let active: T | undefined;
  for (const tranche of tranches) {
    if (tranche.startDate <= dayKey) {
      active = tranche;
    } else {
      break;
    }
  }
  return active;
}

export function nthInstallmentDayKey(
  firstInstallmentDayKey: string,
  k: number,
  paymentDay: number,
  weekendRule?: WeekendRule,
): string {
  if (!Number.isInteger(k) || k < 1) {
    throw new Error("k debe ser un entero ≥ 1");
  }
  if (k === 1) return firstInstallmentDayKey;
  const start = parseDayKey(firstInstallmentDayKey);
  const target = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + (k - 1), 1),
  );
  const day = resolvePaymentDay(
    target.getUTCFullYear(),
    target.getUTCMonth() + 1,
    paymentDay,
  );
  return toDayKey(
    applyWeekendRule(
      new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day)),
      weekendRule,
    ),
  );
}

export function ceilToCents(amount: number): number {
  if (!Number.isFinite(amount)) return amount;
  return Math.ceil(amount * 100) / 100;
}

export function expectedPaymentsUpToNow(args: {
  firstInstallmentDayKey: string;
  startDate: string;
  paymentDay: number;
  termMonths: number;
  firstInstallment: number;
  currentInstallment: number;
  today: string;
  weekendRule?: WeekendRule;
}): { dayKey: string; amount: number }[] {
  const out: { dayKey: string; amount: number }[] = [];
  const hasProrated = args.firstInstallmentDayKey !== args.startDate;
  if (hasProrated) {
    if (args.firstInstallmentDayKey > args.today) return out;
    out.push({
      dayKey: args.firstInstallmentDayKey,
      amount: args.firstInstallment,
    });
  }
  const cap = Math.max(args.termMonths, 0);
  const startK = hasProrated ? 2 : 1;
  for (let k = startK; k <= cap; k++) {
    const dayKey = nthInstallmentDayKey(
      args.firstInstallmentDayKey,
      k,
      args.paymentDay,
      args.weekendRule,
    );
    if (dayKey > args.today) break;
    out.push({ dayKey, amount: args.currentInstallment });
  }
  return out;
}

export function computeInterestBreakdown(args: {
  loan: {
    id: string;
    principal: number;
    startDate: string;
    paymentDay: number;
    termMonths: number;
    firstInstallmentDayKey: string;
  };
  startingPrincipal?: number;
  tranches: readonly Tranche[];
  amortizationEvents: readonly AmortizationEventInput[];
  executedPayments: readonly ExecutedPayment[];
}): InterestBreakdown {
  const effectiveStartingPrincipal = args.startingPrincipal ?? args.loan.principal;
  if (!Number.isFinite(effectiveStartingPrincipal) || effectiveStartingPrincipal < 0) {
    throw new Error("Principal inválido");
  }

  const sortedTranches = [...args.tranches].sort((a, b) =>
    a.startDate.localeCompare(b.startDate),
  );
  const sortedAmort = [...args.amortizationEvents].sort((a, b) =>
    a.dayKey.localeCompare(b.dayKey),
  );
  const sortedPayments = [...args.executedPayments].sort((a, b) =>
    a.dayKey.localeCompare(b.dayKey),
  );

  const startingPrincipal = effectiveStartingPrincipal;
  let totalPrincipalPaid = 0;
  let prevDate = args.loan.startDate;
  const byYear: Record<
    string,
    { interest: number; principal: number; installments: number }
  > = {};
  let totalInterest = 0;
  let totalPrincipal = 0;

  const recordForYear = (
    dayKey: string,
    interest: number,
    principal: number,
    isInstallment: boolean,
  ): void => {
    const year = dayKey.slice(0, 4);
    let cell = byYear[year];
    if (!cell) {
      cell = { interest: 0, principal: 0, installments: 0 };
      byYear[year] = cell;
    }
    cell.interest += interest;
    cell.principal += principal;
    if (isInstallment) cell.installments += 1;
    totalInterest += interest;
    totalPrincipal += principal;
  };

  type StreamEntry =
    | { kind: "payment"; dayKey: string; amount: number }
    | { kind: "amort"; dayKey: string; amount: number; type: "partial" | "full" };
  const stream: StreamEntry[] = [];
  for (const p of sortedPayments) {
    stream.push({ kind: "payment", dayKey: p.dayKey, amount: p.amount });
  }
  for (const a of sortedAmort) {
    stream.push({ kind: "amort", dayKey: a.dayKey, amount: a.amount, type: a.type });
  }
  stream.sort((a, b) => a.dayKey.localeCompare(b.dayKey));

  for (const entry of stream) {
    const tranche = findActiveTranche(sortedTranches, entry.dayKey);
    if (!tranche) continue;
    const days = dayDiff(prevDate, entry.dayKey);
    if (days < 0) continue;

    if (entry.kind === "payment") {
      const isProratedFirst =
        entry.dayKey === args.loan.firstInstallmentDayKey &&
        prevDate === args.loan.startDate &&
        args.loan.firstInstallmentDayKey !== args.loan.startDate;
      const interestDays = isProratedFirst
        ? Math.max(0, days - 1)
        : 0;
      const interestRaw = isProratedFirst
        ? startingPrincipal * (tranche.rate / 100) * (interestDays / 365)
        : (startingPrincipal - totalPrincipalPaid) * (tranche.rate / 100 / 12);
      const interest = ceilToCents(interestRaw);
      const principalPortion = Math.max(
        0,
        ceilToCents(entry.amount - interest),
      );
      totalPrincipalPaid += principalPortion;
      recordForYear(entry.dayKey, interest, principalPortion, true);
    } else {
      const amount = ceilToCents(entry.amount);
      totalPrincipalPaid += amount;
      recordForYear(entry.dayKey, 0, amount, false);
    }

    prevDate = entry.dayKey;
  }

  const remainingPrincipal = Math.max(
    0,
    startingPrincipal - totalPrincipalPaid,
  );

  return { byYear, totalInterest, totalPrincipal, remainingPrincipal };
}

export function mergeRealAndExpectedPayments(args: {
  realPayments: { dayKey: string; amount: number }[];
  expectedPayments: { dayKey: string; amount: number }[];
  tolerance: number;
}): {
  payments: MergedPayment[];
  warnings: ReconciliationWarning[];
} {
  const simByMonth = new Map<
    string,
    { dayKey: string; amount: number }
  >();
  for (const p of args.expectedPayments) {
    simByMonth.set(p.dayKey.slice(0, 7), p);
  }

  const usedSimMonths = new Set<string>();
  const payments: MergedPayment[] = [];
  const warnings: ReconciliationWarning[] = [];

  for (const real of args.realPayments) {
    const month = real.dayKey.slice(0, 7);
    const sim = simByMonth.get(month);
    if (sim !== undefined) usedSimMonths.add(month);
    if (sim !== undefined) {
      const diff = Math.abs(real.amount - sim.amount);
      if (diff > args.tolerance) {
        warnings.push({
          dayKey: real.dayKey,
          expected: sim.amount,
          actual: real.amount,
        });
      }
    }
    payments.push({
      dayKey: real.dayKey,
      amount: real.amount,
      isReal: true,
      ...(sim !== undefined ? { expected: sim.amount } : {}),
    });
  }

  for (const sim of args.expectedPayments) {
    const month = sim.dayKey.slice(0, 7);
    if (usedSimMonths.has(month)) continue;
    payments.push({
      dayKey: sim.dayKey,
      amount: sim.amount,
      isReal: false,
    });
  }

  payments.sort((a, b) => a.dayKey.localeCompare(b.dayKey));

  return { payments, warnings };
}
