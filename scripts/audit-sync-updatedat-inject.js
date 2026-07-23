#!/usr/bin/env node
/**
 * Audit script: detect applyChanges insert cases that strip `updatedAt`
 * without injecting it, for tables whose TABLE_SYNC_STRATEGY uses updatedAt.
 *
 * This catches the bug class that made new fitness exercises invisible on web:
 * the table is pulled via `.gte("updatedAt", since)`, but the insert mutation
 * dropped the field, so newly inserted rows were never returned.
 */

const fs = require("fs");
const path = require("path");

const SYNC_FILE = path.join(__dirname, "..", "convex", "sync", "index.ts");
const content = fs.readFileSync(SYNC_FILE, "utf8");

function extractStrategyTables(content) {
  const match = content.match(/const TABLE_SYNC_STRATEGY[\s\S]*?=\s*\{([\s\S]*?)\n\};/);
  if (!match) throw new Error("Could not find TABLE_SYNC_STRATEGY");
  const block = match[1];
  const tables = [];
  const regex = /^\s+([a-z_]+):\s*\{[\s\S]*?timeField:\s*"(updatedAt|_creationTime)"[\s\S]*?\}/gm;
  let m;
  while ((m = regex.exec(block)) !== null) {
    tables.push({ tableName: m[1], timeField: m[2] });
  }
  return tables.filter((t) => t.timeField === "updatedAt").map((t) => t.tableName);
}

function getCaseBlock(content, tableName) {
  const casePattern = new RegExp(`case "${tableName}":\\s*\\{`);
  const startMatch = content.match(casePattern);
  if (!startMatch) return null;
  const start = startMatch.index + startMatch[0].length;
  let depth = 1;
  let i = start;
  while (i < content.length && depth > 0) {
    if (content[i] === "{") depth++;
    else if (content[i] === "}") depth--;
    i++;
  }
  return content.slice(start, i);
}

function findInsertBlock(caseBlock) {
  const insertMatch = caseBlock.match(/if\s*\(\s*operation\s*===\s*"insert"\s*\)\s*\{/);
  if (!insertMatch) return null;
  const start = insertMatch.index + insertMatch[0].length;
  let depth = 1;
  let i = start;
  while (i < caseBlock.length && depth > 0) {
    if (caseBlock[i] === "{") depth++;
    else if (caseBlock[i] === "}") {
      depth--;
      if (depth === 0) return caseBlock.slice(start, i);
    }
    i++;
  }
  return caseBlock.slice(start, i);
}

const EXCLUDED = new Set(["finance_monthly_summaries"]);
const issues = [];
const skipped = [];
const tables = extractStrategyTables(content);

for (const tableName of tables) {
  if (EXCLUDED.has(tableName)) continue;

  const caseBlock = getCaseBlock(content, tableName);
  if (!caseBlock) {
    skipped.push({ tableName, reason: "No applyChanges case found" });
    continue;
  }
  const insertBlock = findInsertBlock(caseBlock);
  if (!insertBlock) {
    skipped.push({ tableName, reason: "No insert branch found" });
    continue;
  }

  const stripsUpdatedAt = /updatedAt\s*:\s*_drop/.test(insertBlock);
  const injectsUpdatedAt = /updatedAt\s*:\s*Date\.now\(\)|cleanPayload\([^)]*Date\.now\(\)/.test(insertBlock);

  if (stripsUpdatedAt && !injectsUpdatedAt) {
    issues.push({ tableName, reason: "Insert branch drops updatedAt and never injects it" });
  }
}

if (skipped.length > 0) {
  console.log("Skipped (no applyChanges insert branch):");
  for (const s of skipped) {
    console.log(`  - ${s.tableName}: ${s.reason}`);
  }
  console.log("");
}

if (issues.length === 0) {
  console.log("No applyChanges insert branches drop updatedAt without injecting it.");
  process.exit(0);
}

console.log("Tables whose applyChanges insert branch strips updatedAt without injecting it:");
for (const issue of issues) {
  console.log(`  - ${issue.tableName}: ${issue.reason}`);
}
process.exit(1);
