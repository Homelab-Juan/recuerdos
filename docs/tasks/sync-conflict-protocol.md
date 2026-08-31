# sync-conflict-protocol

Status: `to-do`
Depends on: `perf-10-offline-first-startup` (`d5098eb`, done)
GitHub: #4

Define versioned base/local/remote snapshots and optimistic concurrency checks
before any remote pull or queued local write can overwrite the other version.
Preserve both payloads on conflict. No conflict UI in this task.

