// Regression test for FULL_UI_AUDIT findings #3/#4 (recurrings ×7, stores ×4).
//
// Root cause (Prompt 0.1 report): the dev seed's `ensure*` helpers are
// check-then-insert against the local DB only. Repeat/fresh-profile/overlapping
// `?seed=dev-account` runs push same-name rows with new ids; the server keeps
// them all (no by-name unique index, unconditional insert in applyChanges) and
// every later pull mirrors them locally. The list queries are single-table
// SELECTs and cannot fan out, so the 7/4 rows are physical duplicates.
//
// The fix heals duplicates by name: keep one row per name (prefer the one
// referenced by transactions), re-point referencing transactions onto the
// survivor, delete the rest through the repositories (so the deletes sync).
// `planHealDuplicateNamedEntities` below is the pure planner for that heal;
// the seed executes its plan. These tests pin the planner behavior that the
// old ensure-by-first-match logic violated (it kept the first match and left
// the other 6/3 copies in place forever).
import { describe, expect, it } from 'vitest'

import {
  planHealDuplicateNamedEntities,
  type HealNamedRow,
  type HealTxRef,
} from './seedHeal'

function row(id: string, name: string, createdAt: number): HealNamedRow {
  return { id, name, createdAt }
}

describe('planHealDuplicateNamedEntities', () => {
  it('leaves a single existing row untouched (no repoints, no removals)', () => {
    const plan = planHealDuplicateNamedEntities(
      [row('s-1', 'DevSeed · Mercadona', 100)],
      ['DevSeed · Mercadona'],
      [],
    )
    const entry = plan.get('DevSeed · Mercadona')
    expect(entry?.action).toBe('ok')
    if (entry?.action === 'ok') expect(entry.keep.id).toBe('s-1')
  })

  it('reports names with no row as missing so the caller creates exactly one', () => {
    const plan = planHealDuplicateNamedEntities([], ['DevSeed · Mercadona'], [])
    expect(plan.get('DevSeed · Mercadona')?.action).toBe('missing')
  })

  it('heals 4 same-name stores: keeps the tx-referenced survivor, repoints and removes the rest', () => {
    const plan = planHealDuplicateNamedEntities(
      [
        row('s-1', 'DevSeed · Mercadona', 100),
        row('s-2', 'DevSeed · Mercadona', 200),
        row('s-3', 'DevSeed · Mercadona', 300),
        row('s-4', 'DevSeed · Mercadona', 400),
      ],
      ['DevSeed · Mercadona'],
      [
        { txId: 'tx-a', entityId: 's-3' },
        { txId: 'tx-b', entityId: 's-3' },
        { txId: 'tx-c', entityId: 's-1' },
      ],
    )
    const entry = plan.get('DevSeed · Mercadona')
    expect(entry?.action).toBe('heal')
    if (entry?.action !== 'heal') return
    // s-3 has the most referencing transactions → survivor.
    expect(entry.keep.id).toBe('s-3')
    // Only the tx pointing at a doomed row moves; tx-b already targets s-3.
    expect(entry.repoints).toEqual([{ txId: 'tx-c', fromId: 's-1' }])
    expect([...entry.removeIds].sort()).toEqual(['s-1', 's-2', 's-4'])
  })

  it('with no referencing transactions keeps the oldest row (deterministic)', () => {
    const plan = planHealDuplicateNamedEntities(
      [
        row('r-new', 'DevSeed · Alquiler mensual', 300),
        row('r-old', 'DevSeed · Alquiler mensual', 100),
        row('r-mid', 'DevSeed · Alquiler mensual', 200),
      ],
      ['DevSeed · Alquiler mensual'],
      [],
    )
    const entry = plan.get('DevSeed · Alquiler mensual')
    expect(entry?.action).toBe('heal')
    if (entry?.action !== 'heal') return
    expect(entry.keep.id).toBe('r-old')
    expect(entry.repoints).toEqual([])
    expect([...entry.removeIds].sort()).toEqual(['r-mid', 'r-new'])
  })

  it('ignores tx refs pointing at ids outside the duplicate group', () => {
    const plan = planHealDuplicateNamedEntities(
      [row('s-1', 'DevSeed · Farmacia Centro', 100), row('s-2', 'DevSeed · Farmacia Centro', 200)],
      ['DevSeed · Farmacia Centro'],
      [{ txId: 'tx-ghost', entityId: 'deleted-long-ago' }],
    )
    const entry = plan.get('DevSeed · Farmacia Centro')
    expect(entry?.action).toBe('heal')
    if (entry?.action !== 'heal') return
    expect(entry.keep.id).toBe('s-1')
    expect(entry.repoints).toEqual([])
    expect(entry.removeIds).toEqual(['s-2'])
  })

  it('heals each target name independently in one pass', () => {
    const refs: HealTxRef[] = [{ txId: 'tx-1', entityId: 'a-2' }]
    const plan = planHealDuplicateNamedEntities(
      [row('a-1', 'DevSeed · A', 100), row('a-2', 'DevSeed · A', 200), row('b-1', 'DevSeed · B', 100)],
      ['DevSeed · A', 'DevSeed · B'],
      refs,
    )
    const a = plan.get('DevSeed · A')
    expect(a?.action).toBe('heal')
    if (a?.action === 'heal') {
      expect(a.keep.id).toBe('a-2')
      expect(a.removeIds).toEqual(['a-1'])
    }
    expect(plan.get('DevSeed · B')?.action).toBe('ok')
  })
})
