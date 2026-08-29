# sync-conflict-protocol

Status: `not-started`  
Depends on: `perf-10-offline-first-startup` (`d5098eb`)

Define versioned base/local/remote snapshots and optimistic concurrency checks
before any remote pull or queued local write can overwrite the other version.
Preserve both payloads on conflict. No conflict UI in this task.

