#!/usr/bin/env node
// scripts/gen-opengym-catalogue.mjs — generates server/internal/opengym/catalogue.json
// from the vendored openGym data (web/src/vendor/opengym, upstream v1.4.7):
//
//   exercises-data.js         EXDB rows + EXALIAS (drawing-id -> canonical-id)
//   exercise-muscle-map.json  the muscleMap overlay (bp/primaries/secondaries/muscleWeights)
//   catalogue-v13-ids.json    the classic core (search tie-break, priorOf)
//
// The overlay is baked in exactly the way frontend/src/lib/exercises.ts applies
// it (catalogueExercise: {...ex, ...metadata}), so the Go side reads one flat
// list. `sm` stays raw: SECONDARY_ADDITIONS — the conservative catalogue
// additions smOf applies at read time — is baked in as `secondaryAdditions`,
// kept here so a dataset refresh does not erase them (same reason as upstream).
//
// Run from the repo root: node scripts/gen-opengym-catalogue.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const VENDOR = path.join(ROOT, 'web/src/vendor/opengym')
const OUT = path.join(ROOT, 'server/internal/opengym/catalogue.json')

const src = fs.readFileSync(path.join(VENDOR, 'exercises-data.js'), 'utf8')

// exercises-data.js stores both lists as JSON.parse('<escaped json>'): scan
// for the closing quote, honouring the \' and \\ escapes the generator wrote.
function jsonAfter(key) {
  const i = src.indexOf(key)
  if (i < 0) throw new Error('exercises-data.js: not found: ' + key)
  let q = i + key.length
  let out = ''
  for (;;) {
    const ch = src[q]
    if (ch === '\\') {
      out += src[q + 1] === "'" ? "'" : src.slice(q, q + 2)
      q += 2
      continue
    }
    if (ch === "'") break
    out += ch
    q++
  }
  return JSON.parse(out)
}

const EXDB = jsonAfter("export const EXDB=JSON.parse('")
const EXALIAS = jsonAfter("export const EXALIAS=JSON.parse('")
const MUSCLE_MAP = JSON.parse(fs.readFileSync(path.join(VENDOR, 'exercise-muscle-map.json'), 'utf8'))
const V13_IDS = JSON.parse(fs.readFileSync(path.join(VENDOR, 'catalogue-v13-ids.json'), 'utf8'))

// frontend/src/lib/exercises.ts SECONDARY_ADDITIONS: conservative additions to
// `sm`, applied by smOf at read time; the raw dataset is never mutated.
const SECONDARY_ADDITIONS = {
  '0027': ['rear deltoids'], // barbell bent over row
  '0293': ['rear deltoids'], // dumbbell bent over row
  '0499': ['rear deltoids'], // inverted row
  '0861': ['rear deltoids'], // cable seated row
  '4133': ['lower back'], // kettlebell suitcase deadlift (#693)
  '10189': ['lower back'], // weighted plate deadlift rear lunge with overhead press (#693)
}

// catalogueExercise (exercises.ts): where someone has drawn the muscles more
// precisely, that layer sits on top of the EXDB row — the same spread.
const catalogueExercise = ex => {
  const md = MUSCLE_MAP[ex.id]
  return md ? { ...ex, ...md } : { ...ex }
}

const out = {
  exercises: EXDB.map(catalogueExercise),
  aliases: EXALIAS,
  v13Ids: V13_IDS,
  secondaryAdditions: SECONDARY_ADDITIONS,
}

fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n')
console.log(`wrote ${path.relative(ROOT, OUT)}: ${out.exercises.length} exercises, ${Object.keys(out.aliases).length} aliases, ${out.v13Ids.length} v13 ids`)
