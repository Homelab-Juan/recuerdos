#!/usr/bin/env python3
import re

path = "convex/sync/index.ts"
with open(path, "r", encoding="utf-8") as f:
    content = f.read()

# 1. Add recordDeletion helper if not present
if "async function recordDeletion(" not in content:
    record_deletion = '''/**
 * Remember a deletion so other clients can be told to remove the same row.
 * We hard-delete the domain row but keep a small tombstone in sync_deletions.
 * Old tombstones can be garbage-collected once all devices have pulled them.
 */
async function recordDeletion(
  ctx: { db: any },
  userId: Id<"users">,
  tableName: string,
  recordId: string,
): Promise<void> {
  const existing = await ctx.db
    .query("sync_deletions")
    .withIndex("by_record", (q: any) => q.eq("tableName", tableName).eq("recordId", recordId))
    .first();
  if (existing) return;
  await ctx.db.insert("sync_deletions", {
    userId,
    tableName,
    recordId,
    deletedAt: Date.now(),
  });
}

export const TABLE_MAP = {'''
    content = content.replace("export const TABLE_MAP = {", record_deletion, 1)
    print("-> Added recordDeletion helper")
else:
    print("-> recordDeletion helper already present")

# 2. Add sync_deletions to TABLE_MAP if missing
if '  sync_deletions: "sync_deletions",' not in content:
    content = content.replace(
        '  share_grants: "share_grants",\n} as const;',
        '  share_grants: "share_grants",\n  sync_deletions: "sync_deletions",\n} as const;',
        1,
    )
    print("-> Added sync_deletions to TABLE_MAP")
else:
    print("-> sync_deletions already in TABLE_MAP")

# 3. Add sync_deletions to TABLES if missing
if '"sync_deletions"' not in content.split("export const TABLES: TableName[] = {")[1].split("];")[0]:
    content = content.replace(
        '  "share_grants",\n];',
        '  "share_grants",\n  "sync_deletions",\n];',
        1,
    )
    print("-> Added sync_deletions to TABLES")
else:
    print("-> sync_deletions already in TABLES")

# 4. Wrap switch in try/catch and add recordDeletion call if not already done
if 'try {' not in content.split("for (const change of sorted) {")[1].split("if (accepted.length > 0)")[0]:
    content = content.replace(
        "      switch (tableName as TableName) {",
        "      try {\n        switch (tableName as TableName) {",
        1,
    )

    # Use regex to find the switch end and wrap it
    pattern = r'(\s+// finance_monthly_summaries is computed server-side[^\n]*\n\s+}\n)(\n\s+accepted\.push\(recordId\);)'
    match = re.search(pattern, content)
    if not match:
        raise ValueError("Could not find switch end block")

    old_block = match.group(0)
    indent = len(match.group(1).split("\n")[-2]) - len(match.group(1).split("\n")[-2].lstrip())
    spaces = " " * (indent - 2)  # indent of the switch body
    catch_spaces = " " * (indent - 4)  # indent of the try/catch (same as switch)
    new_block = match.group(1) + f'''
{catch_spaces}if (operation === "delete") {{
{catch_spaces}  await recordDeletion(ctx, userId, tableName, recordId);
{catch_spaces}}}

{spaces}accepted.push(recordId);
{catch_spaces}}} catch (err) {{
{catch_spaces}  console.error('[sync] applyChanges: error processing change', {{ tableName, operation, recordId, err }});
{catch_spaces}  rejected.push(recordId);
{catch_spaces}  continue;
{catch_spaces}}}'''
    content = content.replace(old_block, new_block, 1)
    print("-> Wrapped switch in try/catch and added recordDeletion call")
else:
    print("-> try/catch already present")

# 5. Update SyncTableStrategy type to allow deletedAt
if '"deletedAt"' not in content.split("type SyncTableStrategy =")[1].split("const TABLE_SYNC_STRATEGY:")[0]:
    content = content.replace(
        'timeField: "updatedAt" | "_creationTime" }\n  | { kind: "via_routines"; timeField: "updatedAt" | "_creationTime" }',
        'timeField: "updatedAt" | "_creationTime" | "deletedAt" }\n  | { kind: "via_routines"; timeField: "updatedAt" | "_creationTime" }',
        1,
    )
    print("-> Updated SyncTableStrategy type")
else:
    print("-> SyncTableStrategy type already allows deletedAt")

# 6. Add sync_deletions to TABLE_SYNC_STRATEGY
if "sync_deletions:" not in content.split("const TABLE_SYNC_STRATEGY: Record<TableName, SyncTableStrategy> = {")[1]:
    content = content.replace(
        '  share_grants:               { kind: "user", index: "by_owner_updatedAt", field: "ownerId", timeField: "updatedAt" },\n};',
        '  share_grants:               { kind: "user", index: "by_owner_updatedAt", field: "ownerId", timeField: "updatedAt" },\n\n  // ── Delete tombstones ────────────────────────────────────────────\n  sync_deletions:             { kind: "user", index: "by_user_deletedAt", field: "userId", timeField: "deletedAt" },\n};',
        1,
    )
    print("-> Added sync_deletions to TABLE_SYNC_STRATEGY")
else:
    print("-> sync_deletions already in TABLE_SYNC_STRATEGY")

with open(path, "w", encoding="utf-8") as f:
    f.write(content)

print("Done")
