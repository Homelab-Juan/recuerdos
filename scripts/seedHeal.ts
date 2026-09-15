// Pure planner for dev-seed duplicate healing (FULL_UI_AUDIT findings #3/#4).
//
// Background: the dev seed (`scripts/seed-dev-account-data.ts`, run via
// `?seed=dev-account`) historically used check-then-insert by name against the
// local DB only. Repeat, fresh-profile, or overlapping runs pushed same-name
// rows with new ids; the server keeps them all (no by-name unique index,
// unconditional insert in `convex/sync/applyChanges.ts`) and every later pull
// mirrors them locally. The finance list queries are single-table SELECTs and
// cannot fan out, so N same-name rows render N times (recurrings ×7, stores
// ×4 in the audit).
//
// This module plans the heal — keep exactly one row per target name (prefer
// the one referenced by transactions so no tx is orphaned), re-point
// transactions that reference doomed duplicates onto the survivor, delete the
// rest. It is intentionally dependency-free (no repository imports) so the
// regression test stays hermetic; the seed script executes the plan through
// the real repositories (deletes enqueue sync tombstones, so the server
// converges too).
//
// English identifiers/docs per repo convention; dev-only seed tooling.

export interface HealNamedRow {
  id: string
  name: string
  createdAt: number
}

export interface HealTxRef {
  txId: string
  entityId: string
}

export interface HealRepoint {
  txId: string
  fromId: string
}

export type HealEntry =
  | { action: 'missing' }
  | { action: 'ok'; keep: HealNamedRow }
  | { action: 'heal'; keep: HealNamedRow; repoints: HealRepoint[]; removeIds: string[] }

/**
 * Plan duplicate healing for each target name.
 *
 * - No row with the name → `{ action: 'missing' }` (caller creates exactly one).
 * - Exactly one row → `{ action: 'ok', keep }` (nothing to do).
 * - Several rows → `{ action: 'heal', keep, repoints, removeIds }` where `keep`
 *   is the candidate with the most referencing transactions (ties broken by
 *   oldest `createdAt`, then smallest `id`, so the choice is deterministic),
 *   `repoints` moves every transaction pointing at a doomed duplicate onto
 *   the survivor, and `removeIds` lists the doomed rows. Tx refs pointing at
 *   ids outside the group are ignored (stale references to long-deleted rows).
 */
export function planHealDuplicateNamedEntities(
  rows: HealNamedRow[],
  targetNames: string[],
  txRefs: HealTxRef[],
): Map<string, HealEntry> {
  const refCountByEntity = new Map<string, number>()
  for (const ref of txRefs) {
    refCountByEntity.set(ref.entityId, (refCountByEntity.get(ref.entityId) ?? 0) + 1)
  }

  const plan = new Map<string, HealEntry>()
  for (const name of targetNames) {
    const matches = rows.filter((r) => r.name === name)
    if (matches.length === 0) {
      plan.set(name, { action: 'missing' })
      continue
    }
    if (matches.length === 1) {
      plan.set(name, { action: 'ok', keep: matches[0] })
      continue
    }

    const inGroup = new Set(matches.map((r) => r.id))
    const ordered = [...matches].sort((a, b) => {
      const refsA = refCountByEntity.get(a.id) ?? 0
      const refsB = refCountByEntity.get(b.id) ?? 0
      if (refsA !== refsB) return refsB - refsA
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
    const keep = ordered[0]
    const doomed = new Set(ordered.slice(1).map((r) => r.id))
    const repoints: HealRepoint[] = []
    for (const ref of txRefs) {
      if (doomed.has(ref.entityId)) repoints.push({ txId: ref.txId, fromId: ref.entityId })
    }
    plan.set(name, { action: 'heal', keep, repoints, removeIds: [...doomed] })
  }
  return plan
}
