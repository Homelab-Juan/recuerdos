-- ADR 0032 D5: the compaction checkpoint plane — versioned, IMMUTABLE,
-- conversation-scoped summaries with ENTRY-LEVEL provenance and
-- deletion/invalidation semantics. A conversation has ONE active head
-- pointer (ai_compaction_head), replaced atomically by compare-and-swap
-- against the previous head; concurrent compaction attempts cannot
-- overwrite a newer valid checkpoint. Checkpoints are owner-scoped like
-- every harness plane (household_id + owner_user_id, FK on
-- household_memberships): the other household member sees none of it
-- (hidden ≡ missing).
--
-- Lineage: every checkpoint records its parent (NULL = root), the source
-- message-seq range it covers ([source_start_seq, source_end_seq), the
-- ai_messages.seq scale — end EXCLUSIVE) and the source digest the
-- runtime validates staleness against. A child's range must EXTEND the
-- head's coverage and be monotonic (the store enforces).
--
-- Entries (ai_compaction_entries) are the versioned structured summary's
-- units (objective/constraints/decision/preference/current_state/
-- unresolved/pending/entity/evidence/uncertainty); each entry carries its
-- OWN provenance list (ai_compaction_provenance) — refs {kind, id, hash,
-- conversation/seq where relevant} — never one global reference list.
-- The provenance table is INDEXED for precise invalidation: the
-- (ref_kind, ref_id, ...) index answers "which entries cite source X"
-- in one query, the basis of the deletion/supersession propagation.
--
-- Derived payload text is purged on invalidation/redaction (summary →
-- '{}', entry text → '', redacted marker set) — the rows are the record,
-- the text is the content (the memory plane's deletion discipline).
-- Conversation deletion purges checkpoints + entries + provenance + head
-- in the SAME complete deletion transaction as the transcript (ADR 0032
-- D5; the DeleteConversation tx owns it).

-- +goose Up

CREATE TABLE IF NOT EXISTS ai_compaction_checkpoints (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    -- sequence is the per-conversation monotonic version (1 = root);
    -- UNIQUE per conversation scope so a CAS collision can never land.
    sequence INTEGER NOT NULL,
    -- parent_checkpoint_id is the lineage link (NULL = root). The store
    -- derives it from the active head at create time — never caller-
    -- supplied against a different head.
    parent_checkpoint_id TEXT,
    -- The covered source range on the ai_messages.seq scale, END
    -- EXCLUSIVE: the checkpoint summarizes [source_start_seq,
    -- source_end_seq). Incremental children must extend the parent's
    -- coverage (start <= parent.end AND end > parent.end) — the store
    -- enforces the monotonic extension.
    source_start_seq INTEGER NOT NULL,
    source_end_seq INTEGER NOT NULL,
    -- The digest of the covered sources: staleness detection validates
    -- it against the transcript (the runtime's job; the store stores it
    -- and requires it non-empty).
    source_digest TEXT NOT NULL DEFAULT '',
    -- Versioned structured-summary schema + the estimator/model/shim
    -- identity the checkpoint was produced with (D3/D5 metadata).
    summary_schema_version TEXT NOT NULL DEFAULT '',
    estimator_version TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    shim_id TEXT NOT NULL DEFAULT '',
    shim_version TEXT NOT NULL DEFAULT '',
    -- The summary payload (versioned schema document). Purged to '{}'
    -- on invalidation/redaction — the derived text leaves with the
    -- marker.
    summary TEXT NOT NULL DEFAULT '{}',
    -- Token accounting metadata (D3): the summary's and the covered
    -- sources' token counts. Accounting rows, not payload — they
    -- survive invalidation.
    summary_tokens INTEGER NOT NULL DEFAULT 0,
    source_tokens INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    -- The invalidation markers (the deletion table's discipline): an
    -- invalidated checkpoint keeps its row, purges its derived text and
    -- never returns active again. reason is the bounded label ('' =
    -- none); redacted flags the payload purge.
    invalidated_at TEXT,
    invalidation_reason TEXT NOT NULL DEFAULT '',
    redacted INTEGER NOT NULL DEFAULT 0 CHECK (redacted IN (0,1)),
    UNIQUE (id, household_id, owner_user_id),
    UNIQUE (conversation_id, household_id, owner_user_id, sequence),
    FOREIGN KEY (conversation_id, household_id, owner_user_id)
        REFERENCES ai_conversations (id, household_id, owner_user_id),
    FOREIGN KEY (parent_checkpoint_id, household_id, owner_user_id)
        REFERENCES ai_compaction_checkpoints (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
-- The lineage walk: children of one checkpoint (the descendant cascade
-- of an invalidation).
CREATE INDEX IF NOT EXISTS idx_ai_compaction_checkpoints_parent
    ON ai_compaction_checkpoints (parent_checkpoint_id)
    WHERE parent_checkpoint_id IS NOT NULL;
-- The per-conversation version order (the head's monotonic basis).
CREATE INDEX IF NOT EXISTS idx_ai_compaction_checkpoints_conv
    ON ai_compaction_checkpoints (conversation_id, household_id, owner_user_id, sequence);

-- The atomic active head: ONE row per conversation, the compare-and-swap
-- target of CreateCheckpoint (the store swaps it against the expected
-- head id + sequence; a losing CAS is a conflict, never an overwrite).
CREATE TABLE IF NOT EXISTS ai_compaction_head (
    conversation_id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    checkpoint_id TEXT NOT NULL,
    -- The head checkpoint's sequence, denormalised for the CAS's
    -- version predicate (the ADR 0032 D5 "compare-and-swap against the
    -- previous head and source digest").
    sequence INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id, household_id, owner_user_id)
        REFERENCES ai_conversations (id, household_id, owner_user_id),
    FOREIGN KEY (checkpoint_id, household_id, owner_user_id)
        REFERENCES ai_compaction_checkpoints (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);

-- The structured summary's entries: one row per entry, position-ordered.
-- Entry ids are stable within their checkpoint (incremental compaction
-- may carry an entry forward under the SAME id — the descendant-
-- dependency rule reads that). Text is the derived content: purged to
-- '' with the redacted marker on precise entry redaction or whole-
-- checkpoint invalidation.
CREATE TABLE IF NOT EXISTS ai_compaction_entries (
    checkpoint_id TEXT NOT NULL,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    category TEXT NOT NULL CHECK (category IN ('objective',
        'constraints', 'decision', 'preference', 'current_state',
        'unresolved', 'pending', 'entity', 'evidence', 'uncertainty')),
    text TEXT NOT NULL DEFAULT '',
    redacted INTEGER NOT NULL DEFAULT 0 CHECK (redacted IN (0,1)),
    PRIMARY KEY (checkpoint_id, household_id, owner_user_id, entry_id),
    FOREIGN KEY (checkpoint_id, household_id, owner_user_id)
        REFERENCES ai_compaction_checkpoints (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_compaction_entries_checkpoint
    ON ai_compaction_entries (checkpoint_id, position);

-- Per-entry provenance (D5): each entry's exact refs to the sources
-- presented to the summarizer — message, tool_result (the ai_tool_calls
-- run_id:seq key), evidence (claim id or source key), memory (item id)
-- or record (domain record id). Hash where applicable (message content /
-- memory statement digests); conversation/message-seq where relevant.
-- Unknown or invented references reject the checkpoint (the store's
-- validation + ValidateCheckpointSources). Purged refs ride with their
-- entry's checkpoint delete (cascade); the row survives redaction as the
-- invalidation record.
CREATE TABLE IF NOT EXISTS ai_compaction_provenance (
    checkpoint_id TEXT NOT NULL,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0,
    ref_kind TEXT NOT NULL CHECK (ref_kind IN ('message', 'tool_result',
        'evidence', 'memory', 'record')),
    ref_id TEXT NOT NULL,
    ref_hash TEXT NOT NULL DEFAULT '',
    ref_conversation_id TEXT NOT NULL DEFAULT '',
    ref_message_seq INTEGER,
    PRIMARY KEY (checkpoint_id, household_id, owner_user_id, entry_id, seq),
    FOREIGN KEY (checkpoint_id, household_id, owner_user_id, entry_id)
        REFERENCES ai_compaction_entries (checkpoint_id, household_id, owner_user_id, entry_id) ON DELETE CASCADE,
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
-- The precise-invalidation index: "which entries cite source X" — the
-- deletion/supersession propagation's one query (message redaction,
-- tool-result purge, memory revise/supersede/delete).
CREATE INDEX IF NOT EXISTS idx_ai_compaction_provenance_source
    ON ai_compaction_provenance (ref_kind, ref_id, household_id, owner_user_id);

-- +goose Down

DROP TABLE IF EXISTS ai_compaction_provenance;
DROP TABLE IF EXISTS ai_compaction_entries;
DROP TABLE IF EXISTS ai_compaction_head;
DROP TABLE IF EXISTS ai_compaction_checkpoints;