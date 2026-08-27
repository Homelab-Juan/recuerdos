#!/usr/bin/env bash
#
# check-sync-strategy-creationtime.sh
#
# Checks that every table using timeField: "_creationTime" in the sync
# strategy is truly append-only (no UPDATE or DELETE in applyChanges).
# Tables that support updates MUST use timeField: "updatedAt" so that
# pulls after the first creation still pick up modified documents.
#
# This catches the bug where a table that accepts updates uses _creationTime
# as the sync watermark — Convex _creationTime never changes on patch/delete,
# so the next pull misses the updated rows entirely.
#
# Usage: bash scripts/check-sync-strategy-creationtime.sh

set -euo pipefail
FILE_STRAT="convex/sync/strategies.ts"
FILE_SWITCH="convex/sync/applyChanges.ts"
if [ ! -f "$FILE_STRAT" ]; then echo "ERROR: $FILE_STRAT not found — run from repo root"; exit 1; fi
if [ ! -f "$FILE_SWITCH" ]; then echo "ERROR: $FILE_SWITCH not found — run from repo root"; exit 1; fi

node -e '
const fs = require("fs");
const srcStrat = fs.readFileSync("convex/sync/strategies.ts", "utf-8");
const srcIndex = fs.readFileSync("convex/sync/applyChanges.ts", "utf-8");

// 1. Find all tables using _creationTime in TABLE_SYNC_STRATEGY
const stratStart = srcStrat.indexOf("const TABLE_SYNC_STRATEGY");
const stratEnd = srcStrat.indexOf("\n}", stratStart) + 2;
const stratBlock = srcStrat.slice(stratStart, stratEnd);

const creationTimeTables = [];
const entryRe = /(\w+):\s*\{[^}]*?timeField:\s*"_creationTime"/g;
let m;
while ((m = entryRe.exec(stratBlock)) !== null) creationTimeTables.push(m[1]);

// Also include via_* child tables that still use _creationTime
const viaRe = /(\w+):\s*\{[^}]*?kind:\s*"via_\w+"[^}]*?timeField:\s*"_creationTime"/g;
while ((m = viaRe.exec(stratBlock)) !== null) {
  if (!creationTimeTables.includes(m[1])) creationTimeTables.push(m[1]);
}

if (creationTimeTables.length === 0) {
  console.log("No tables with timeField: _creationTime found");
  process.exit(0);
}

// 2. Case-block parser for the switch(tableName) in applyChanges
const sw = srcIndex.indexOf("switch (tableName as TableName)");
if (sw === -1) { console.error("Cannot find switch(tableName)"); process.exit(1); }
const swOpen = srcIndex.indexOf("{", sw);
const body = srcIndex.slice(swOpen);

let pos = 0;
const cases = {};
while (pos < body.length) {
  const rem = body.slice(pos);
  const caseRe = /^\s*case\s+"([^"]+)":\s*\{/m;
  const cm = rem.match(caseRe);
  if (!cm) break;
  const name = cm[1];
  const caseStart = pos + cm.index;
  const afterOpen = caseStart + cm[0].length;
  const rem2 = body.slice(afterOpen);
  const nextCase = rem2.search(/\n\s*case\s+"/);
  const endSwitch = rem2.search(/\n\};?\s*$/);
  const defaultCase = rem2.search(/\n\s*default\s*:/);
  const nextPos = [nextCase, endSwitch, defaultCase].filter(x => x >= 0);
  const endPos = nextPos.length > 0 ? Math.min(...nextPos) : rem2.length;
  cases[name] = body.slice(caseStart, afterOpen + endPos);
  pos = afterOpen + endPos;
}

// 3. Check each _creationTime table
let violations = [];
const padding = Math.max(...creationTimeTables.map(t => t.length), 0);
console.log("── Checking _creationTime sync strategy ──\n");
for (const t of creationTimeTables) {
  const c = cases[t];
  if (!c) { console.log("  ?  " + t.padEnd(padding) + "  case not found"); continue; }
  const hasUpdate = /operation\s*===\s*["'\''"]update["'\''"]/.test(c);
  const hasDelete = /operation\s*===\s*["'\''"]delete["'\''"]/.test(c);
  if (hasUpdate || hasDelete) {
    violations.push(t);
    console.log("  ✗  " + t.padEnd(padding) + "  has " +
      (hasUpdate ? "UPDATE" : "") + (hasUpdate && hasDelete ? "+" : "") +
      (hasDelete ? "DELETE" : "") + " but uses _creationTime");
  } else {
    console.log("  ✓  " + t.padEnd(padding) + "  append-only (no UPDATE/DELETE)");
  }
}

console.log();
if (violations.length === 0) {
  console.log("✓ All _creationTime tables are append-only — no violations");
  process.exit(0);
} else {
  console.log("✗ " + violations.length + " violation(s). Tables with UPDATE/DELETE");
  console.log("  must use timeField: \"updatedAt\" with a by_*_updatedAt index.");
  console.log("  Fix: add updatedAt to the Convex schema, set it on UPDATE in");
  console.log("  applyChanges, add an index, and switch the strategy entry.");
  process.exit(1);
}
'
