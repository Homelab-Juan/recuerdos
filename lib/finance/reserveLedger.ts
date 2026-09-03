// ── Pure reserve-ledger model (ADR-05) ──────────────────────────────────────
//
// A reserve's (provisioning or emergency-kind) history and derived state are a
// pure function of three existing tables, never stored as the sole authority:
//   • the plan book          → finance_emergency_funds.totalAllocated
//   • the virtual top-ups    → finance_emergency_fund_allocations (each row a
//                              top-up line; the `topUp` op appends, `update`
//                              resets them in a coarse reset)
//   • the tagged ledger lines → finance_wealth_allocations lines carrying the
//                              reserve purpose tags (emergency_fund /
//                              reserve_withdrawal / provisioning_drawdown)
//
// Derived values — effective pool, per-obligation `reserved(o)`, `withdrawn`,
// `available` — are recomputed here on demand, deterministically, with an
// injectable `today` where time matters. This module has NO UI / SQLite /
// Convex imports: it is the read-only math that feeds A1's pacing
// (`quotaForObligation` / `sumMonthlyQuotas` / `redistributeAfterWithdrawal`).
// It produces their input (per-obligation `reserved(o)` + the unattributed
// `buffer`); it never re-derives the pace.

const EPS = 0.0001

export type ReserveLedgerFund = {
  id: string
  kind: 'emergency' | 'provisioning'
  totalAllocated: number
}

/** A `finance_emergency_fund_allocations` row (a top-up line). */
export type ReserveLedgerAllocation = {
  amount: number
  createdAt: number
}

/** A `finance_wealth_allocations` line carrying a reserve purpose tag. */
export type ReserveLedgerLine = {
  amount: number
  purpose: string
  reserveId?: string | null
  recurringId?: string | null
  createdAt?: number
}

/** A provisioning obligation (A1's `{ recurring, children }` shape). */
export type ReserveLedgerObligation = {
  recurring: { id?: string; amount?: number }
  children: { id?: string }[]
}

export type ReserveLedgerReplay = {
  /** Per-obligation `reserved(o)`, keyed by the obligation's parent recurring id. */
  reserved: Record<string, number>
  /** The unattributed remainder of the pool (undifferentiated top-up funding). */
  buffer: number
}

// A ledger line "belongs to" a fund when its purpose + reference resolve to it:
//  • a provisioning fund owns reserve_withdrawal / provisioning_drawdown lines
//    whose `reserveId` is the fund;
//  • an emergency fund owns emergency_fund lines whose `reserveId` is the fund
//    OR that carry no `reserveId` at all (legacy pre-m0019 lines attribute to
//    the single active emergency-kind reserve — B's per-kind singleton makes
//    that unambiguous).
function lineAttributesTo(fund: ReserveLedgerFund, line: ReserveLedgerLine): boolean {
  if (line.purpose === 'reserve_withdrawal' || line.purpose === 'provisioning_drawdown') {
    return fund.kind === 'provisioning' && line.reserveId != null && line.reserveId === fund.id
  }
  if (line.purpose === 'emergency_fund') {
    return fund.kind === 'emergency' && (line.reserveId == null || line.reserveId === fund.id)
  }
  return false
}

// The withdrawal door for a fund, derived from its tagged lines:
//  • a provisioning reserve is withdrawn via `reserve_withdrawal` lines
//    (the dedicated emergency-withdrawal door, Scope 6);
//  • an emergency reserve is withdrawn via `emergency_fund` lines.
// Drawdowns (`provisioning_drawdown`) are NOT withdrawals — they already
// reduce the plan book (decision #2), so they never count here.
export function withdrawnByReserve(fund: ReserveLedgerFund, lines: ReserveLedgerLine[]): number {
  const purpose = fund.kind === 'provisioning' ? 'reserve_withdrawal' : 'emergency_fund'
  let sum = 0
  for (const line of lines) {
    if (line.purpose !== purpose || !lineAttributesTo(fund, line)) continue
    sum += Math.abs(line.amount)
  }
  return sum
}

// The effective pool: the plan book minus what has been withdrawn (derived,
// never stored), clamped at 0.
export function effectivePool(fund: ReserveLedgerFund, lines: ReserveLedgerLine[]): number {
  return Math.max(0, fund.totalAllocated - withdrawnByReserve(fund, lines))
}

// Same computation under the cap-facing name (decision #8 / report risk #3):
// how much of this reserve is still available to draw. Provably identical to
// `effectivePool` — one implementation, two exported names (see the shared
// test in reserveLedger.test.ts).
export function availableForFund(fund: ReserveLedgerFund, lines: ReserveLedgerLine[]): number {
  return effectivePool(fund, lines)
}

// The obligation's annual target (its parent amount — A1's pacing target).
function obligationTarget(obligation: ReserveLedgerObligation): number {
  return Math.max(0, obligation.recurring.amount ?? 0)
}

type ReplayEvent =
  | { type: 'topUp'; amount: number; at: number }
  | { type: 'withdrawal'; amount: number; at: number }
  | { type: 'drawdown'; amount: number; recurringId?: string | null; at: number }

/**
 * Deterministic replay of the reserve ledger into per-obligation `reserved(o)`
 * plus the unattributed `buffer`, processed in `createdAt` order (decision #1).
 *
 *  • top-up lines (allocation rows) add to the buffer, then the buffer is
 *    attributed across obligations in proportion to their annual targets —
 *    "a top-up is undifferentiated funding until A1's pace math assigns it";
 *  • `reserve_withdrawal` (and, for an emergency fund, `emergency_fund`) lines
 *    subtract `W` from the pool pro-rata, `w_o = W · reserved(o) / Σ reserved`
 *    (decision #4); when `Σ reserved === 0` they fall back to A1's documented
 *    handling — no obligation's `reserved` changes, the amount is absorbed by
 *    the buffer;
 *  • `provisioning_drawdown` lines subtract `D` specifically from the
 *    obligation resolved via `line.recurringId` → the owning child (A1's
 *    child → parent split); a line whose reference does not resolve to a known
 *    obligation reduces the unattributed buffer instead (never thrown, never
 *    dropped).
 *
 * No cross-netting: a drawdown or a pro-rata split only touches the obligation
 * it is attributed to (the pro-rata split is the documented exception, not
 * netting that hides drift). A final clamp guarantees
 * `Σ reserved(o) + buffer ≤ effectivePool(fund, lines)`, which guards the
 * `update`-with-allocations coarse reset.
 */
export function replayReserved(
  fund: ReserveLedgerFund,
  allocations: ReserveLedgerAllocation[],
  lines: ReserveLedgerLine[],
  obligations: ReserveLedgerObligation[],
  today: Date = new Date(),
): ReserveLedgerReplay {
  // `today` is accepted for signature parity with A1's time-injectable math.
  // The replay is ordered by createdAt, so it is not consumed here; reference
  // it so the parameter is intentionally part of the contract.
  void today

  const count = obligations.length
  const reserved: number[] = new Array<number>(count).fill(0)
  const targets = obligations.map(obligationTarget)
  const totalTarget = targets.reduce((sum, value) => sum + value, 0)
  let buffer = 0

  // A drawdown line's `recurringId` points at the paid child installment; the
  // obligation is the one that owns that child (or is the flat recurring).
  const resolveObligationIndex = (recurringId?: string | null): number => {
    if (recurringId == null) return -1
    const id = String(recurringId)
    for (let i = 0; i < count; i += 1) {
      for (const child of obligations[i].children) {
        if (child.id != null && String(child.id) === id) return i
      }
      if (obligations[i].recurring.id != null && String(obligations[i].recurring.id) === id) return i
    }
    return -1
  }

  // Attribute undifferentiated top-up funding across obligations in proportion
  // to their annual targets. A proportional split — not a pacing formula.
  const distributeBuffer = (): void => {
    if (buffer <= EPS) {
      buffer = 0
      return
    }
    if (totalTarget <= EPS) return // nothing to attribute to; keep as buffer
    for (let i = 0; i < count; i += 1) {
      if (targets[i] > 0) reserved[i] += (targets[i] / totalTarget) * buffer
    }
    buffer = 0
  }

  // Collect this fund's events in createdAt order (stable for equal timestamps).
  const events: ReplayEvent[] = []
  for (const allocation of allocations) {
    events.push({ type: 'topUp', amount: Math.max(0, allocation.amount), at: allocation.createdAt })
  }
  for (const line of lines) {
    if (!lineAttributesTo(fund, line)) continue
    const at = line.createdAt ?? 0
    const magnitude = Math.abs(line.amount)
    if (line.purpose === 'provisioning_drawdown') {
      events.push({ type: 'drawdown', amount: magnitude, recurringId: line.recurringId, at })
    } else if (line.purpose === 'reserve_withdrawal' || line.purpose === 'emergency_fund') {
      events.push({ type: 'withdrawal', amount: magnitude, at })
    }
  }
  events.sort((a, b) => a.at - b.at)

  for (const event of events) {
    if (event.type === 'topUp') {
      buffer += event.amount
      distributeBuffer()
    } else if (event.type === 'withdrawal') {
      const W = event.amount
      const totalReserved = reserved.reduce((sum, value) => sum + value, 0)
      if (totalReserved > EPS) {
        for (let i = 0; i < count; i += 1) {
          reserved[i] = Math.max(0, reserved[i] - W * (reserved[i] / totalReserved))
        }
      } else {
        // A1's documented Σ = 0 handling: no obligation's reserved changes, so
        // the withdrawal is absorbed by the unattributed buffer.
        buffer -= W
      }
    } else {
      const D = event.amount
      const index = resolveObligationIndex(event.recurringId)
      if (index >= 0) {
        reserved[index] = Math.max(0, reserved[index] - D)
      } else {
        buffer -= D
      }
    }
  }

  distributeBuffer()

  let total = buffer + reserved.reduce((sum, value) => sum + value, 0)
  const pool = effectivePool(fund, lines)
  if (total <= EPS) {
    buffer = 0
    for (let i = 0; i < count; i += 1) reserved[i] = 0
  } else if (total > pool + EPS) {
    const scale = pool / total
    buffer *= scale
    for (let i = 0; i < count; i += 1) reserved[i] *= scale
  }

  const result: Record<string, number> = {}
  for (let i = 0; i < count; i += 1) {
    const key = obligations[i].recurring.id != null ? String(obligations[i].recurring.id) : `obligation-${i}`
    result[key] = reserved[i]
  }
  return { reserved: result, buffer }
}
