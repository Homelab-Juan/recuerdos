#!/usr/bin/env python3
import re

path = "convex/sync/index.ts"
with open(path, "r", encoding="utf-8") as f:
    content = f.read()

# 1. Wrap the switch in a try block
content = content.replace(
    "      switch (tableName as TableName) {",
    "      try {\n        switch (tableName as TableName) {",
)

# 2. After the switch, add recordDeletion call and wrap with catch
old_block = '''        // finance_monthly_summaries is computed server-side — client must NOT push
      }

      accepted.push(recordId);
    }'''

new_block = '''        // finance_monthly_summaries is computed server-side — client must NOT push
      }

      if (operation === "delete") {
        await recordDeletion(ctx, userId, tableName, recordId);
      }

      accepted.push(recordId);
    } catch (err) {
      console.error('[sync] applyChanges: error processing change', { tableName, operation, recordId, err });
      rejected.push(recordId);
      continue;
    }'''

if old_block not in content:
    raise ValueError("Could not find the switch end block to replace")

content = content.replace(old_block, new_block)

with open(path, "w", encoding="utf-8") as f:
    f.write(content)

print("Updated", path)
