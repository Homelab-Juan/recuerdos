package ai

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"time"
)

const insightListLimit = 20

// AiInsight is an explicitly saved AI answer with its provenance
// (DOMAIN_MODEL §5.3). Ephemeral answers are not insights until saved;
// visibility never exceeds the requester's rights over the cited
// sources; AI outputs stay excluded from deterministic aggregates
// (DATA_GOVERNANCE §8).
type AiInsight struct {
	ID            string     `json:"id"`
	Question      string     `json:"question"`
	ResponseText  string     `json:"answer"`
	ProviderClass string     `json:"provider_class"`
	ModelID       string     `json:"model_id,omitempty"`
	Citations     []Citation `json:"citations"`
	CreatedAt     time.Time  `json:"created_at"`
	Stale         bool       `json:"stale"`
	StaleReason   string     `json:"stale_reason,omitempty"`
}

// insightSourceRefs is the stored source_refs document: the server-
// attached citations, bounded entity ids the answer cited, and the tool
// calls that produced them (replayable for the staleness check).
type insightSourceRefs struct {
	Citations []Citation `json:"citations"`
	EntityIDs []string   `json:"entity_ids"`
	Calls     []ToolCall `json:"calls,omitempty"`
}

// insightRecord is the storage shape (private columns beyond the DTO).
type insightRecord struct {
	ID            string
	HouseholdID   string
	RequestedBy   string
	Question      string
	ResponseText  string
	ProviderClass string
	ModelID       string
	ScopeDigest   string
	ScopeLabels   string // JSON []ScopeLabel
	SourceRefs    string // JSON insightSourceRefs
	SyncSnapshot  string // JSON snapshot document
	CreatedAt     string
}

// InsightStore persists ai_insights (migration 00013). Save and Delete
// write their payload-free audit row in the same transaction.
type InsightStore struct{ DB *sql.DB }

func (s *InsightStore) Save(ctx context.Context, rec insightRecord, auditEvent string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_insights (id, household_id, requested_by, question, response_text,
			provider_class, model_id, scope_digest, scope_labels, source_refs, sync_snapshot, created_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
		rec.ID, rec.HouseholdID, rec.RequestedBy, rec.Question, rec.ResponseText,
		rec.ProviderClass, rec.ModelID, rec.ScopeDigest, rec.ScopeLabels,
		rec.SourceRefs, rec.SyncSnapshot, rec.CreatedAt); err != nil {
		return err
	}
	if err := commitAuditTx(ctx, tx, auditEvent, rec.RequestedBy, rec.HouseholdID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *InsightStore) List(ctx context.Context, householdID, userID string, limit int) ([]insightRecord, error) {
	if limit <= 0 || limit > 50 {
		limit = insightListLimit
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, question, response_text, provider_class, model_id,
			scope_digest, scope_labels, source_refs, sync_snapshot, created_at
		FROM ai_insights
		WHERE household_id=? AND requested_by=?
		ORDER BY created_at DESC, id DESC
		LIMIT ?`, householdID, userID, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []insightRecord
	for rows.Next() {
		var r insightRecord
		if err := rows.Scan(&r.ID, &r.Question, &r.ResponseText, &r.ProviderClass, &r.ModelID,
			&r.ScopeDigest, &r.ScopeLabels, &r.SourceRefs, &r.SyncSnapshot, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// Delete removes one insight (hard delete: AI outputs are not domain
// history). Returns false when the id is absent for this requester —
// hidden ≡ missing.
func (s *InsightStore) Delete(ctx context.Context, householdID, userID, id string) (bool, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx, `
		DELETE FROM ai_insights WHERE id=? AND household_id=? AND requested_by=?`,
		id, householdID, userID)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, err
	}
	if n == 1 {
		if err := commitAuditTx(ctx, tx, "ai.insight.delete", userID, householdID); err != nil {
			return false, err
		}
	}
	if err := tx.Commit(); err != nil {
		return false, err
	}
	return n == 1, nil
}

// commitAuditTx appends one payload-free audit row (actor + household +
// event type; details stay '{}') inside the caller's transaction.
func commitAuditTx(ctx context.Context, tx *sql.Tx, event, actor, household string) error {
	_, err := tx.ExecContext(ctx, `
		INSERT INTO audit_events (id,event_type,actor_user_id,subject_user_id,household_id,details,created_at)
		VALUES (?,?,?,?,?,'{}',?)`,
		newID(), event, actor, actor, household, fmtTime(time.Now()))
	return err
}

// newID mints a UUIDv4-shaped id (same shape as training's).
func newID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	raw := hex.EncodeToString(b)
	return raw[:8] + "-" + raw[8:12] + "-" + raw[12:16] + "-" + raw[16:20] + "-" + raw[20:]
}

func fmtTime(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

func parseTime(raw string) time.Time {
	t, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil {
		return time.Time{}
	}
	return t
}

// scopeDigest hashes the authorisation context an insight was produced
// under: household + requester + scope labels + contract/derivation
// versions. A mismatch on read means scope, membership or derivation
// changed — the quoted numbers may be stale.
func scopeDigest(householdID, userID string, scopes []ScopeLabel, contractVersion string, derivationVersion int) string {
	sorted := append([]ScopeLabel(nil), scopes...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	h := sha256.New()
	fmt.Fprintf(h, "%s\x00%s\x00", householdID, userID)
	for _, s := range sorted {
		fmt.Fprintf(h, "%s\x00", s)
	}
	fmt.Fprintf(h, "%s\x00%d", contractVersion, derivationVersion)
	return hex.EncodeToString(h.Sum(nil))
}

func scopeLabelStrings(scopes []ScopeLabel) []string {
	out := make([]string, 0, len(scopes))
	for _, s := range scopes {
		out = append(out, string(s))
	}
	return out
}

// snapshotFields extracts the sync-state fields an insight's quoted
// numbers depend on. Training (covered windows, sync time/state),
// Health (§5.2 ingestion snapshot, covered range, counts, gaps,
// truncation) and bundle (per-domain contract/derivation versions)
// keys are all collected when present; a change in any of them
// invalidates the insight on read.
func snapshotFields(meta map[string]any) map[string]any {
	out := map[string]any{}
	if meta == nil {
		return out
	}
	for _, key := range []string{
		// training
		"covered_windows", "last_sync_at", "sync_state",
		// health
		"ingestion_snapshot_at", "covered_range", "point_count",
		"distinct_day_count", "excluded_null_utc_points", "truncated",
		// bundle (ADR 0020)
		"training_contract_version", "training_derivation_version",
		"health_contract_version", "health_derivation_version",
		// shared
		"derivation_version", "contract_version",
	} {
		if v, ok := meta[key]; ok {
			out[key] = v
		}
	}
	return out
}

func jsonDocument(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return "{}"
	}
	return string(b)
}

// jsonEqual compares a stored JSON document with a live value
// (json.Marshal sorts map keys, so the comparison is order-stable).
func jsonEqual(stored string, live any) bool {
	return stored == jsonDocument(live)
}

func metaInt(v any) int {
	switch n := v.(type) {
	case int:
		return n
	case int64:
		return int(n)
	case float64:
		return int(n)
	}
	return 0
}

// collectEntityIDs gathers bounded entity ids from a tool result
// (depth-limited walk, deduplicated, first-seen order). Weekly summaries
// cite weeks, not entities — an empty result is honest, not a defect.
func collectEntityIDs(data any, limit int) []string {
	var out []string
	seen := map[string]bool{}
	var walk func(v any, depth int)
	walk = func(v any, depth int) {
		if len(out) >= limit || depth > 6 {
			return
		}
		switch t := v.(type) {
		case map[string]any:
			if id, ok := t["id"].(string); ok && id != "" && !seen[id] {
				seen[id] = true
				out = append(out, id)
			}
			for _, val := range t {
				walk(val, depth+1)
			}
		case []any:
			for _, item := range t {
				walk(item, depth+1)
			}
		}
	}
	walk(data, 0)
	return out
}
