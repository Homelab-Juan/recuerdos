#!/usr/bin/env node
/**
 * Audit script: detect local SQLite id vs Convex convexId mismatches in repositories.
 *
 * The bug pattern that bit us in `lib/repositories/fitness/routineRepository.ts`:
 *   - The domain model exposed `exerciseId = row.convexId ?? row.id` (the Convex id).
 *   - But update/delete mutations looked up rows by `eq(fitnessExercises.id, exerciseId)`
 *     (the local id).
 *   For locally created rows both ids are the same, but for synced rows they
 *   differ, so updates/deletes on synced rows fail with "not found".
 *
 * This script scans all TypeScript files under `lib/repositories` and flags
 * files where the exposed id source and the mutation lookup column look
 * inconsistent.
 *
 * It is intentionally simple (regex-based). Review flagged files manually;
 * some matches may be false positives (e.g. helper functions that do not
 * receive a caller-provided id).
 */

const fs = require('fs')
const path = require('path')

const REPOSITORIES_ROOT = path.join(__dirname, '..', 'lib', 'repositories')

const IGNORED_DIRS = ['__tests__', '__mocks__', 'node_modules']

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.includes(entry.name)) continue
      walk(fullPath, out)
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      out.push(fullPath)
    }
  }
  return out
}

const files = fs.existsSync(REPOSITORIES_ROOT) ? walk(REPOSITORIES_ROOT) : []

// Match both `id: ...` and `*Id: ...` property assignments, with optional
// casts and convexId ?? id fallback expressions.
const ID_PROPERTY_RE = /\b(id|[A-Za-z_]\w*Id)\s*:\s*(?:\()?\s*row\.(convexId|id)(?:\s*as\s+\w+)?(?:\s*\?\?[^,)]*)?(?:\))?/g

// Mutation lookup pattern. RHS must be the function parameter (e.g. `id` or
// `exerciseId`), not a property like `existing.id`.
const MUTATION_LOOKUP_RE = /eq\(\s*([A-Za-z_][\w]*)\.(id|convexId)\s*,\s*(\w+)\s*\)/g

// Extract module-level functions and arrow-function constants.
function extractFunctions(text) {
  const functions = []

  // Named function declarations: async function getById<T>(id: string) { ... }
  const funcDeclRe = /(?:async\s+)?function\s+(\w+)(?:<[^>]+>)?\s*\(([^)]*)\)\s*\{/g
  // Arrow-function constants: const update = async (id: string) => { ... }
  const arrowRe = /const\s+(\w+)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*(?::\s*[\w<>]+)?\s*=>\s*\{/g

  for (const re of [funcDeclRe, arrowRe]) {
    const matches = [...text.matchAll(re)]
    for (const match of matches) {
      const name = match[1]
      const paramsText = match[2]
      const startIdx = match.index
      const braceStart = text.indexOf('{', startIdx + match[0].indexOf('{'))
      if (braceStart === -1) continue

      let depth = 1
      let endIdx = braceStart + 1
      while (endIdx < text.length && depth > 0) {
        const ch = text[endIdx]
        if (ch === '{') depth++
        else if (ch === '}') depth--
        endIdx++
      }
      const body = text.slice(braceStart + 1, endIdx - 1)

      // Extract parameter names. Each part looks like `name: type` or `name = default`.
      const params = paramsText
        .split(',')
        .map((p) => p.trim().split(/\s*[:=]\s*/)[0])
        .filter(Boolean)

      functions.push({ name, params, body, startIdx })
    }
  }

  return functions
}

function analyzeFile(filePath) {
  const text = fs.readFileSync(filePath, 'utf8')
  const lines = text.split('\n')

  const idSources = new Map()
  const idMatches = [...text.matchAll(ID_PROPERTY_RE)]
  for (const m of idMatches) {
    const prop = m[1]
    const source = m[2] // 'convexId' or 'id'
    const existing = idSources.get(prop)
    const normalized = source === 'convexId' ? 'convexId' : 'local'
    if (existing && existing !== normalized) {
      idSources.set(prop, 'convexIdFallback')
    } else {
      idSources.set(prop, normalized)
    }
  }

  const functions = extractFunctions(text)
  const mismatches = []

  for (const fn of functions) {
    const lookupMatches = [...fn.body.matchAll(MUTATION_LOOKUP_RE)]
    for (const lm of lookupMatches) {
      const table = lm[1]
      const lookupColumn = lm[2] // 'id' or 'convexId'
      const lookupParam = lm[3]

      // Only consider the lookup if the rhs variable is a parameter of the function.
      if (!fn.params.includes(lookupParam)) continue

      let domainSource = idSources.get(lookupParam)

      // Fallback: if the parameter is `id`, any top-level id property in the
      // file is relevant.
      if (!domainSource && lookupParam === 'id') {
        for (const source of idSources.values()) {
          domainSource = source
          break
        }
      }

      if (!domainSource) continue

      const mismatch =
        (domainSource === 'convexId' || domainSource === 'convexIdFallback') &&
        lookupColumn === 'id'

      const reverseMismatch =
        domainSource === 'local' && lookupColumn === 'convexId'

      if (mismatch || reverseMismatch) {
        const lineNumber = text.slice(0, fn.startIdx).split('\n').length
        mismatches.push({
          function: fn.name,
          line: lineNumber,
          param: lookupParam,
          domainSource,
          lookupColumn,
          table,
          type: mismatch
            ? 'DOMAIN_ID_IS_CONVEXID_BUT_MUTATION_LOOKUPS_BY_LOCAL_ID'
            : 'DOMAIN_ID_IS_LOCAL_BUT_MUTATION_LOOKUPS_BY_CONVEXID',
        })
      }
    }
  }

  return { idSources, mismatches }
}

function relativePath(filePath) {
  return path.relative(process.cwd(), filePath)
}

const issues = []

for (const filePath of files) {
  const { mismatches } = analyzeFile(filePath)
  if (mismatches.length > 0) {
    issues.push({
      file: relativePath(filePath),
      mismatches,
    })
  }
}

if (issues.length === 0) {
  console.log('No local/convexId ID mismatches detected in lib/repositories.')
  process.exit(0)
}

console.log(`Found ${issues.length} file(s) with potential local/convexId ID mismatches:\n`)
for (const issue of issues) {
  console.log(`File: ${issue.file}`)
  for (const m of issue.mismatches) {
    console.log(
      `  - ${m.function} (line ~${m.line}): ${m.type}\n` +
      `    param: "${m.param}" domain source: ${m.domainSource}, lookup: ${m.table}.${m.lookupColumn}`
    )
  }
  console.log('')
}

process.exit(1)
