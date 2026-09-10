// Read-only duplicate-group detector for local SQLite databases.
//
// Implements the detection queries from docs/tasks/MIGRATION_PROPOSALS.md:
//   Proposal 1 — duplicate (user_id, day_key) groups in fitness_calendar_assignments
//   Proposal 2 — duplicate (user_id, type) groups in health_trackers,
//                plus health_events / health_tracker_items counts per tracker in each group
//
// Read-only contract: the database is opened with mode=ro and immutable=1 is NOT
// used (so a live WAL is still readable via its -wal/-shm sidecar files). No
// INSERT/UPDATE/DELETE is executed. Only the tables it needs to read are read.
//
// Usage: node scripts/detect-duplicates-local.mjs <path-to-bitacora.db> [...more paths]
// Output: JSON on stdout (and a human-readable summary on stderr), one entry per
// database file. Machine-readable so results can be pasted straight into
// docs/tasks/DUPLICATE_DETECTION_RESULTS.md.

import { DatabaseSync } from 'node:sqlite'
import { statSync } from 'node:fs'
import { basename, resolve } from 'node:path'

// Env defaults: exec_args/argv and --experimental-sqlite both enable node:sqlite.
const SQLITE_FLAGS = [
  '--experimental-sqlite',
  '--no-warnings',
]

function openReadOnly(path) {
  // immutable=1 would skip WAL sidecar reads; we deliberately omit it.
  return new DatabaseSync(`file:${path}?mode=ro`, { open: true })
}

function duplicateGroups(db, { table, keyColumns, orderBy }) {
  const cols = keyColumns.map((c) => `"${c}"`).join(', ')
  const sql = `
    SELECT ${cols}, COUNT(*) AS n
    FROM "${table}"
    GROUP BY ${cols}
    HAVING COUNT(*) > 1
    ORDER BY ${orderBy}`
  return db.prepare(sql).all()
}

function groupRows(db, { table, keyColumns, keys }) {
  const where = keyColumns.map((c) => `"${c}" = ?`).join(' AND ')
  const sql = `SELECT * FROM "${table}" WHERE ${where} ORDER BY updated_at DESC, created_at DESC, id ASC`
  const params = keyColumns.map((c) => keys[c])
  return db.prepare(sql).all(...params).filter((row) =>
    keyColumns.every((c) => String(row[c]) === String(keys[c])),
  )
}

function childCounts(db, { table, fkColumn, trackerId }) {
  const sql = `SELECT COUNT(*) AS n FROM "${table}" WHERE "${fkColumn}" = ?`
  return db.prepare(sql).get(trackerId).n
}

function detectOneDb(path) {
  const stat = statSync(path)
  const db = openReadOnly(path)

  try {
    const fitnessGroups = duplicateGroups(db, {
      table: 'fitness_calendar_assignments',
      keyColumns: ['user_id', 'day_key'],
      orderBy: 'user_id, day_key',
    }).map((g) => ({
      key: { userId: g.user_id, dayKey: g.day_key },
      count: Number(g.n),
      rows: groupRows(db, {
        table: 'fitness_calendar_assignments',
        keyColumns: ['user_id', 'day_key'],
        keys: { user_id: g.user_id, day_key: g.day_key },
      }),
    }))

    const healthGroups = duplicateGroups(db, {
      table: 'health_trackers',
      keyColumns: ['user_id', 'type'],
      orderBy: 'user_id, type',
    }).map((g) => {
      const rows = groupRows(db, {
        table: 'health_trackers',
        keyColumns: ['user_id', 'type'],
        keys: { user_id: g.user_id, type: g.type },
      }).map((row) => ({
        ...row,
        healthEventsCount: childCounts(db, { table: 'health_events', fkColumn: 'tracker_id', trackerId: row.id }),
        healthTrackerItemsCount: childCounts(db, { table: 'health_tracker_items', fkColumn: 'tracker_id', trackerId: row.id }),
      }))
      return {
        key: { userId: g.user_id, type: g.type },
        count: Number(g.n),
        rows,
      }
    })

    // Safety net: these are the ONLY tables the queries above read.
    const readTables = ['fitness_calendar_assignments', 'health_trackers', 'health_events', 'health_tracker_items']
    return {
      db: resolve(path),
      file: basename(path),
      sizeBytes: stat.size,
      fitnessCalendarAssignments: { duplicateGroupCount: fitnessGroups.length, groups: fitnessGroups },
      healthTrackers: { duplicateGroupCount: healthGroups.length, groups: healthGroups },
      tablesRead: readTables,
    }
  } finally {
    db.close()
  }
}

function main() {
  const paths = process.argv.slice(2)
  if (paths.length === 0) {
    console.error(`Usage: node ${SQLITE_FLAGS.join(' ')} scripts/detect-duplicates-local.mjs <path-to-bitacora.db> [...more paths]`)
    console.error('Read-only: opens each DB with mode=ro, runs only SELECT/GROUP BY queries, closes the DB.')
    process.exit(1)
  }

  const results = paths.map((p) => detectOneDb(p))

  for (const r of results) {
    const totalFitness = r.fitnessCalendarAssignments.groups.reduce((acc, g) => acc + g.count, 0)
    const totalHealth = r.healthTrackers.groups.reduce((acc, g) => acc + g.count, 0)
    console.error(
      `${r.file}: fitness duplicate groups=${r.fitnessCalendarAssignments.duplicateGroupCount} (rows=${totalFitness}), ` +
      `health duplicate groups=${r.healthTrackers.duplicateGroupCount} (rows=${totalHealth})`,
    )
  }

  console.log(JSON.stringify(results, null, 2))
}

main()
