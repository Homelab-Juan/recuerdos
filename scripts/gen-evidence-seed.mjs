#!/usr/bin/env node
// scripts/gen-evidence-seed.mjs — ADR 0029 D5 (M4): generate the seeded
// evidence knowledge base from the vendored upstream research data.
//
// Inputs (committed, vendored — see server/internal/ai/evidence/vendor/
// UPSTREAM.md): claims/*.jsonl, sources/*.jsonl, topics.json from upstream
// 0x2668/evidence-coach @ ac8f8a7. The seed skill itself
// (server/internal/ai/skills/evidence-coach.md): its [TOPIC-NN] citations
// define the mandatory coverage.
//
// Outputs (committed, derived — regenerate, never hand-edit):
//   server/internal/ai/evidence/seed/claims.jsonl    the selected claims
//   server/internal/ai/evidence/seed/sources.jsonl   their sources (+ supersession closure)
//   server/internal/ai/evidence/seed/manifest.json   coverage-honesty data
//   server/internal/platform/migrations/00021_ai_evidence.sql  tables + INSERTs
//
// Selection rules (deterministic — the same inputs always produce the
// same outputs; owner decision 2026-12-30, ADR 0029 D1 "seed subset"):
//   1. EVERY SAF (safety-screening) claim — the strictest category.
//   2. EVERY claim the seed skill cites ([TOPIC-NN]).
//   3. Centre-stride fill of the remaining topics (topics.json order,
//      SAF last) up to --target (default 200), so the seed is a SPREAD
//      of the research, not a prefix of it.
//   Sources: every selected claim's source + the transitive supersession
//   closure (a superseded source stays resolvable — ADR 0028's conflicts
//   discipline applied to sources).
//   Redistribution flag: pmcid present (open-access candidate) →
//   "full-text"; otherwise "quotes-only". Enforced in the KB tools and
//   exports; the full source texts are never ingested (they are not even
//   vendored — the raw fields are pointers).
//   Quotation cap: ≤200 words per quote (owner decision #5). The
//   generator FAILS on a violation; the read path also truncates
//   defensively. A claim summary carries at most two quotations — the
//   schema holds one; the cap is documented for future multi-quote ports.
//
// The full 614-claim port is a re-run, not a rewrite:
//   node scripts/gen-evidence-seed.mjs --full
//
// Run from the repo root: node scripts/gen-evidence-seed.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const AI = path.join(ROOT, 'server/internal/ai')
const VENDOR = path.join(AI, 'evidence/vendor')
const SEED = path.join(AI, 'evidence/seed')
const SKILL = path.join(AI, 'skills/evidence-coach.md')
const MIGRATION = path.join(ROOT, 'server/internal/platform/migrations/00021_ai_evidence.sql')
const UPSTREAM_COMMIT = 'ac8f8a7'

const args = process.argv.slice(2)
const FULL = args.includes('--full')
const targetIdx = args.indexOf('--target')
const TARGET = targetIdx >= 0 ? Number(args[targetIdx + 1]) : 200
if (!FULL && (!Number.isInteger(TARGET) || TARGET < 1)) {
  console.error(`gen-evidence-seed: bad --target ${args[targetIdx + 1]}`)
  process.exit(1)
}

// ---------- load the vendored data ----------

const readJSONL = (file) =>
  fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l))

const topics = JSON.parse(fs.readFileSync(path.join(VENDOR, 'topics.json'), 'utf8'))
const topicOrder = topics.map((t) => t.prefix) // SAF, POP, STR, END, CLB, MON, NUT, BEH
const claimsByTopic = new Map()
for (const prefix of topicOrder) {
  claimsByTopic.set(prefix, readJSONL(path.join(VENDOR, 'claims', `${prefix}.jsonl`)))
}
const claimByID = new Map()
for (const c of claimsByTopic.values()) {
  for (const claim of c) {
    if (claimByID.has(claim.id)) throw new Error(`duplicate claim id ${claim.id}`)
    claimByID.set(claim.id, claim)
  }
}

// Sources: dedupe by key (a source cited by two topics appears in both
// files — 274 rows / 267 keys). The copies are TOPIC-SCOPED and differ
// in note/raw (and occasionally venue/title formatting): first copy in
// topics.json order wins — a documented rule, never a merge (the
// topic-scoped raw lists must not mix).
const sourcesByKey = new Map()
for (const prefix of topicOrder) {
  for (const s of readJSONL(path.join(VENDOR, 'sources', `${prefix}.jsonl`))) {
    if (!sourcesByKey.has(s.key)) sourcesByKey.set(s.key, s)
  }
}

// ---------- selection ----------

const words = (s) => (s ?? '').trim().split(/\s+/).filter(Boolean).length

// Rule 2: every claim the seed skill cites. A citation with no claim is
// a skill/data drift — fail loudly, never drop it silently.
const skillText = fs.readFileSync(SKILL, 'utf8')
const cited = new Set()
for (const m of skillText.matchAll(/\b(SAF|POP|STR|END|CLB|MON|NUT|BEH)-\d{2}\b/g)) {
  if (!claimByID.has(m[0])) throw new Error(`skill cites ${m[0]} but no such claim exists`)
  cited.add(m[0])
}

const selected = new Set()
// Rule 1: every SAF claim.
for (const c of claimsByTopic.get('SAF') ?? []) selected.add(c.id)
// Rule 2: every cited claim.
for (const id of cited) selected.add(id)
// Rule 3: centre-stride fill (skipped by --full).
const fillReport = {}
if (!FULL) {
  const fillTopics = topicOrder.filter((t) => t !== 'SAF')
  const remaining = Math.max(0, TARGET - selected.size)
  fillTopics.forEach((prefix, i) => {
    let k = Math.floor(remaining / fillTopics.length)
    if (i < remaining % fillTopics.length) k++
    const pool = (claimsByTopic.get(prefix) ?? []).filter((c) => !selected.has(c.id))
    const picked = []
    for (let j = 0; j < k && j < pool.length; j++) {
      // Centre-stride: spread the picks across the WHOLE topic file,
      // never a prefix (the seed must be a spread of the research).
      const idx = Math.min(pool.length - 1, Math.floor(((j + 0.5) * pool.length) / k))
      if (!picked.includes(pool[idx])) picked.push(pool[idx])
    }
    for (const c of picked) selected.add(c.id)
    fillReport[prefix] = picked.length
  })
}

// Deterministic order: topics.json order, then claim id within a topic.
const selectedClaims = topicOrder
  .flatMap((prefix) => claimsByTopic.get(prefix) ?? [])
  .filter((c) => selected.has(c.id))
  .sort((a, b) => a.id.localeCompare(b.id))

// Quotation cap: ≤200 words per quote (owner decision #5).
for (const c of selectedClaims) {
  const w = words(c.quote)
  if (w > 200) throw new Error(`claim ${c.id} quote is ${w} words, want ≤200`)
}

// Sources: the selected claims' sources + the supersession closure.
const selectedSources = []
const seenSources = new Set()
const queue = selectedClaims.map((c) => c.source)
while (queue.length > 0) {
  const key = queue.shift()
  if (seenSources.has(key)) continue
  const s = sourcesByKey.get(key)
  if (!s) throw new Error(`claim source ${key} missing from the vendor data`)
  seenSources.add(key)
  selectedSources.push(s)
  if (s.superseded) queue.push(s.superseded)
}
// Distribute in vendor order (topic files, line order) for stable diffs:
// a source sorts under the topic of the first claim referencing it;
// closure-only sources sort last, then by key.
function topicOfSource(source) {
  for (const prefix of topicOrder) {
    if ((claimsByTopic.get(prefix) ?? []).some((c) => c.source === source.key)) return prefix
  }
  return '?'
}
selectedSources.sort((a, b) => {
  const ta = topicOfSource(a), tb = topicOfSource(b)
  if (ta !== tb) return ta.localeCompare(tb)
  return a.key.localeCompare(b.key)
})

// Redistribution flag (owner decision #5): pmcid present → open-access
// candidate → "full-text"; otherwise "quotes-only". Derived, documented.
const redistributionOf = (s) => (s.pmcid ? 'full-text' : 'quotes-only')

// ---------- emit ----------

const jsonLine = (obj) => JSON.stringify(obj) + '\n'

fs.mkdirSync(SEED, { recursive: true })
fs.writeFileSync(
  path.join(SEED, 'claims.jsonl'),
  selectedClaims
    .map((c) =>
      jsonLine({
        id: c.id, source: c.source, raw: c.raw, quote: c.quote, claim: c.claim,
        number: c.number, population: c.population, contested: c.contested,
        used_for: c.used_for, check: c.check,
      }),
    )
    .join(''),
)
fs.writeFileSync(
  path.join(SEED, 'sources.jsonl'),
  selectedSources
    .map((s) =>
      jsonLine({
        key: s.key, title: s.title, authors: s.authors, year: s.year, venue: s.venue,
        doi: s.doi ?? '', pmid: s.pmid ?? '', pmcid: s.pmcid ?? '', url: s.url ?? '',
        level: s.level, practitioner: s.practitioner, raw: s.raw,
        meta_verified: s.meta_verified ?? '', superseded: s.superseded ?? '',
        note: s.note ?? '', redistribution: redistributionOf(s),
      }),
    )
    .join(''),
)

function topicOfClaim(c) {
  const m = /^([A-Z]{3})-\d{2}$/.exec(c.id)
  return m ? m[1] : '?'
}

const countBy = (list, get) =>
  list.reduce((acc, x) => ((acc[get(x)] = (acc[get(x)] ?? 0) + 1), acc), {})

const manifest = {
  upstream: {
    repo: 'https://github.com/0x2668/evidence-coach',
    commit: UPSTREAM_COMMIT,
    fetched: '2026-12-30',
    totals: {
      claims: claimByID.size,
      sources: sourcesByKey.size,
      contested: [...claimByID.values()].filter((c) => c.contested).length,
      topics: countBy([...claimByID.values()], topicOfClaim),
    },
  },
  seed: {
    full_port: FULL,
    target_claims: FULL ? null : TARGET,
    claims: selectedClaims.length,
    sources: selectedSources.length,
    contested: selectedClaims.filter((c) => c.contested).length,
    topics: countBy(selectedClaims, (c) => topicOfClaim(c)),
    rules: FULL
      ? ['full port: every upstream claim + every source (supersession closure)']
      : [
          'every SAF (safety-screening) claim',
          'every claim the seed skill cites ([TOPIC-NN])',
          `centre-stride fill of the remaining topics (topics.json order) up to ${TARGET}`,
          'sources = the selected claims\' sources + the supersession closure',
        ],
    fill_report: FULL ? null : fillReport,
  },
}
fs.writeFileSync(path.join(SEED, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n')

// ---------- the migration ----------

const sqlStr = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`)
const sqlBool = (v) => (v ? 1 : 0)

const header = `-- ADR 0029 D5 (M4): the evidence knowledge base — the upstream research
-- claims/sources behind every number the coach gives. GLOBAL content
-- (no household/owner columns): research is not personal data, both
-- principals see the same KB (the two-principal test asserts it). The
-- seed is a curated SUBSET of the upstream research (coverage honesty:
-- the tool results label it; an empty search is a coverage gap, never a
-- verdict). Regenerate with scripts/gen-evidence-seed.mjs (full port:
-- --full); never hand-edit the INSERTs.
--
-- Redistribution (owner decision 2026-12-30 #5): ai_evidence_sources.
-- redistribution is 'full-text' (pmcid present — open-access candidate)
-- or 'quotes-only'; the KB tools and exports enforce it. The source
-- texts themselves are never ingested (upstream does not redistribute
-- them either — the raw fields are pointers): the KB stores citation
-- metadata, structured claim summaries and short attributed quotations
-- (≤200 words per quote; ≤2 quotations per claim summary — the schema
-- holds one, the cap is documented for future multi-quote ports).

-- +goose Up

CREATE TABLE IF NOT EXISTS ai_evidence_sources (
    key             TEXT PRIMARY KEY,
    title           TEXT NOT NULL,
    authors         TEXT NOT NULL DEFAULT '',
    year            INTEGER,
    venue           TEXT NOT NULL DEFAULT '',
    doi             TEXT NOT NULL DEFAULT '',
    pmid            TEXT NOT NULL DEFAULT '',
    pmcid           TEXT NOT NULL DEFAULT '',
    url             TEXT NOT NULL DEFAULT '',
    level           TEXT NOT NULL DEFAULT '',
    practitioner    INTEGER NOT NULL DEFAULT 0,
    meta_verified   TEXT NOT NULL DEFAULT '',
    superseded_key  TEXT NOT NULL DEFAULT '',
    note            TEXT NOT NULL DEFAULT '',
    redistribution  TEXT NOT NULL DEFAULT 'quotes-only'
);

CREATE TABLE IF NOT EXISTS ai_evidence_claims (
    id           TEXT PRIMARY KEY,
    topic        TEXT NOT NULL,
    source_key   TEXT NOT NULL REFERENCES ai_evidence_sources(key),
    summary      TEXT NOT NULL,
    number       TEXT NOT NULL DEFAULT '',
    population   TEXT NOT NULL DEFAULT '',
    contested    INTEGER NOT NULL DEFAULT 0,
    used_for     TEXT NOT NULL DEFAULT '',
    quote        TEXT NOT NULL DEFAULT '',
    quote_ref    TEXT NOT NULL DEFAULT '',
    check_label  TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_ai_evidence_claims_topic
    ON ai_evidence_claims (topic, id);
CREATE INDEX IF NOT EXISTS idx_ai_evidence_claims_source
    ON ai_evidence_claims (source_key);

`

const inserts =
  selectedSources
    .map((s) => {
      const vals = [
        sqlStr(s.key), sqlStr(s.title), sqlStr(s.authors ?? ''),
        s.year ?? null, sqlStr(s.venue ?? ''), sqlStr(s.doi ?? ''), sqlStr(s.pmid ?? ''),
        sqlStr(s.pmcid ?? ''), sqlStr(s.url ?? ''), sqlStr(s.level ?? ''),
        sqlBool(s.practitioner), sqlStr(s.meta_verified ?? ''),
        sqlStr(s.superseded ?? ''), sqlStr(s.note ?? ''), sqlStr(redistributionOf(s)),
      ].join(', ')
      return `INSERT INTO ai_evidence_sources (key, title, authors, year, venue, doi, pmid, pmcid, url, level, practitioner, meta_verified, superseded_key, note, redistribution) VALUES (${vals});`
    })
    .join('\n') +
  '\n\n' +
  selectedClaims
    .map((c) => {
      const vals = [
        sqlStr(c.id), sqlStr(topicOfClaim(c)), sqlStr(c.source), sqlStr(c.claim),
        sqlStr(c.number ?? ''), sqlStr(c.population ?? ''), sqlBool(c.contested),
        sqlStr(c.used_for ?? ''), sqlStr(c.quote ?? ''), sqlStr(c.raw ?? ''),
        sqlStr(c.check ?? ''),
      ].join(', ')
      return `INSERT INTO ai_evidence_claims (id, topic, source_key, summary, number, population, contested, used_for, quote, quote_ref, check_label) VALUES (${vals});`
    })
    .join('\n') +
  '\n\n-- +goose Down\n\nDROP TABLE IF EXISTS ai_evidence_claims;\nDROP TABLE IF EXISTS ai_evidence_sources;\n'

fs.writeFileSync(MIGRATION, header + inserts)

console.log(
  `gen-evidence-seed: ${FULL ? 'FULL PORT' : `target ${TARGET}`} — ` +
    `${selectedClaims.length} claims (${JSON.stringify(manifest.seed.topics)}), ` +
    `${selectedSources.length} sources → seed/ + 00021_ai_evidence.sql`,
)