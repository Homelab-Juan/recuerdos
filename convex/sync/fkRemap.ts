/**
 * FK remapping helpers for `applyChanges`.
 *
 * When a client pushes an INSERT, it uses locally-generated UUIDs for both
 * the row's PK and any foreign-key fields. After Convex assigns a real
 * `_id` for the inserted row, the SyncEngine rewrites those FK fields to
 * point at the real Convex IDs. This module centralizes that logic.
 */

/**
 * If `value` is a client UUID present in `insertIdMap`, return the real
 * Convex _id; otherwise return `value` unchanged.
 */
export function remapFk(
  value: unknown,
  insertIdMap: Record<string, string>,
): unknown {
  if (typeof value !== 'string') return value
  return insertIdMap[value] ?? value
}

/**
 * Remap multiple FK fields on a payload in one call.
 * Returns a new object with the remapped values.
 */
export function remapFkFields(
  payload: Record<string, unknown>,
  insertIdMap: Record<string, string>,
  fields: string[],
): Record<string, unknown> {
  const out = { ...payload }
  for (const field of fields) {
    if (field in out) {
      out[field] = remapFk(out[field], insertIdMap)
    }
  }
  return out
}

/**
 * Remap an array FK field where each element is a client UUID.
 */
export function remapFkArray(
  arr: unknown,
  insertIdMap: Record<string, string>,
): unknown {
  if (!Array.isArray(arr)) return arr
  return arr.map((v) => remapFk(v, insertIdMap))
}
