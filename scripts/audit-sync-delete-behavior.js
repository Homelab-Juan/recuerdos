#!/usr/bin/env node
/**
 * Audit script: validate cross-device delete propagation via sync_deletions tombstones.
 *
 * Checks:
 * 1. SyncEngine.applyPulledRecords branches on operation === 'delete'.
 * 2. ConvexSyncProvider passes through r.operation (so pulled deletes are applied as deletes).
 * 3. convex/sync/applyChanges.ts defines a sync_deletions tombstone helper, and
 *    emits delete operations for tombstones.
 * 4. The local repositories enqueue delete writes with the synced Convex id (convexId).
 * 5. Domain hooks delete locally and also trigger a sync push (not just local state).
 */

const fs = require("fs");
const path = require("path");

function read(rel) {
  return fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
}

function walk(dir, ext) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walk(full, ext));
    } else if (entry.isFile() && full.endsWith(ext)) {
      results.push(full);
    }
  }
  return results;
}

const issues = [];

// ── 1. SyncEngine.applyPulledRecords must handle delete operations ─────────
const syncEngine = read("lib/sync/SyncEngine.ts");
if (!/change\.operation\s*===?\s*["']delete["']/.test(syncEngine)) {
  issues.push({
    file: "lib/sync/SyncEngine.ts",
    reason: "applyPulledRecords() does not branch on operation 'delete'; pulled delete changes would be applied as insert/update.",
  });
}

// ── 2. ConvexSyncProvider must pass operation through to SyncChange ────────
const convexProvider = read("lib/sync/providers/ConvexSyncProvider.ts");
if (!/operation:\s*r\.operation/.test(convexProvider)) {
  issues.push({
    file: "lib/sync/providers/ConvexSyncProvider.ts",
    reason: "pull() does not use RemoteRecord.operation; deletes from the server would default to 'insert' locally.",
  });
}

// ── 3. convex/sync/applyChanges.ts must implement tombstone delete propagation ──
const convexSync = read("convex/sync/applyChanges.ts");
const convexPull = read("convex/sync/index.ts");
const syncStrategies = read("convex/sync/strategies.ts");

if (!/async function recordDeletion\(/.test(convexSync)) {
  issues.push({
    file: "convex/sync/applyChanges.ts",
    reason: "recordDeletion() helper is missing; deletes cannot be remembered for other devices.",
  });
}

if (!/"sync_deletions"/.test(convexSync)) {
  issues.push({
    file: "convex/sync/applyChanges.ts",
    reason: "sync_deletions is not referenced in convex/sync/applyChanges.ts.",
  });
}

if (!/sync_deletions:\s*"sync_deletions"/.test(syncStrategies)) {
  issues.push({
    file: "convex/sync/strategies.ts",
    reason: "sync_deletions is not in TABLE_MAP.",
  });
}

if (!/operation:\s*isDeletion\s*\?\s*["']delete["']/.test(convexPull)) {
  issues.push({
    file: "convex/sync/index.ts",
    reason: "toSyncRow() does not emit operation: 'delete' for sync_deletions tombstones.",
  });
}

if (!/await recordDeletion\(ctx, userId, tableName, recordId\)/.test(convexSync)) {
  issues.push({
    file: "convex/sync/applyChanges.ts",
    reason: "applyChanges() does not call recordDeletion() after a delete is accepted.",
  });
}

if (!/timeField:\s*["']deletedAt["']/.test(syncStrategies)) {
  issues.push({
    file: "convex/sync/strategies.ts",
    reason: "TABLE_SYNC_STRATEGY does not include a deletedAt timeField for sync_deletions.",
  });
}

// ── 4. Local repository delete patterns ─────────────────────────────────────
const repoFiles = walk(path.join(__dirname, "..", "lib", "repositories"), ".ts");
for (const file of repoFiles) {
  const rel = path.relative(path.join(__dirname, ".."), file);
  const content = fs.readFileSync(file, "utf8");

  const enqueueRe = /enqueueWrite\(\{[\s\S]*?operation:\s*["']delete["'][\s\S]*?\}\)/g;
  let m;
  while ((m = enqueueRe.exec(content)) !== null) {
    const block = m[0];
    if (!/recordId:\s*[^,]*(?:convexId|\?\?)/.test(block)) {
      issues.push({
        file: rel,
        reason: "enqueueWrite(delete) does not clearly prefer convexId over local id for recordId.",
      });
    }
  }

  const deleteRe = /(?:await\s+)?db\.delete\((\w+)\)\.where\(/g;
  let dm;
  while ((dm = deleteRe.exec(content)) !== null) {
    const table = dm[1];
    const nearby = content.slice(Math.max(0, dm.index - 500), dm.index + 800);
    const hasEnqueue = /enqueueWrite\(\{[\s\S]*?operation:\s*["']delete["']/.test(nearby);
    if (!hasEnqueue) {
      issues.push({
        file: rel,
        reason: `db.delete(${table}) found without a nearby enqueueWrite({ operation: 'delete' }).`,
      });
    }
  }
}

// ── 5. Domain hooks delete locally and enqueue a sync delete ───────────────
const domainHookDirs = [
  path.join(__dirname, "..", "domains", "finance", "hooks"),
  path.join(__dirname, "..", "domains", "health", "hooks"),
  path.join(__dirname, "..", "domains", "workouts", "hooks"),
  path.join(__dirname, "..", "domains", "routines", "hooks"),
];
for (const hookDir of domainHookDirs) {
  if (!fs.existsSync(hookDir)) continue;
  for (const file of walk(hookDir, ".ts")) {
    const rel = path.relative(path.join(__dirname, ".."), file);
    const content = fs.readFileSync(file, "utf8");
    if (!content.includes("delete") && !content.includes("remove")) continue;
    const deleteMatches = [...content.matchAll(/(?:async function|const|function)\s+(?:delete|remove)\w*/g)];
    for (const _ of deleteMatches) {
      // heuristic: look for enqueueWrite delete near the delete keyword
      if (!/enqueueWrite\(\{[\s\S]*?operation:\s*["']delete["']/.test(content)) {
        issues.push({
          file: rel,
          reason: "Domain hook performs a delete but does not enqueue a matching sync delete.",
        });
      }
    }
  }
}

// ── Report ───────────────────────────────────────────────────────────────
if (issues.length === 0) {
  console.log("✅ Delete propagation audit passed. sync_deletions tombstone approach looks complete.");
  process.exit(0);
} else {
  console.log(` Delete propagation audit found ${issues.length} issue(s):\n`);
  for (const issue of issues) {
    console.log(`  - ${issue.file}: ${issue.reason}`);
  }
  process.exit(1);
}
