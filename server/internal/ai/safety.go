// safety.go — the M4 safety plane (ADR 0029 D3): deterministic,
// server-owned rules evaluated BEFORE the first provider round, over
// the user's message and the principal's own live memory. Two hard
// stops (emergency/same-day symptoms → fixed referral notice;
// minors/at-risk → fixed scope notice) and two warnings (weak/
// contested evidence behind the claim; expired/soon-expiring
// constraint or goal — owner decisions 2026-12-30 #1/#2).
//
// The rule TABLE is data (migration 00022): enforcement iterates it,
// so a new rule is a new row, never a code change. The run CONTINUES
// after a hard stop (owner reading B): the notices persist on the run
// record, ride as a TRUSTED system block (fixed text — no personal
// data, every provider class gets it), and write-tool calls return
// honest blocked results (no proposal persisted) until the gate
// clears. Warnings reference memory (personal), so they ride the run
// record + owner-scoped events — never the provider input; the
// acknowledgment gate is payload-free and idempotent by state.
//
// The model may add warnings; it NEVER removes or softens a hard stop
// (the boundary negatives test it with an adversarial skill).
package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// The rule kinds (ai_safety_rules.kind).
const (
	SafetyRuleHardStop = "hard_stop"
	SafetyRuleWarning  = "warning"
)

// The write-gate reasons (the blocked tool results carry them).
const (
	writeGateHardStop = "hard_stop"
	writeGateUnacked  = "warnings_unacknowledged"
)

// safetyBlockLimit bounds the injected trusted block in runes: the
// notices are short fixed text, but the rule table is DATA — a
// pathological rule must not blow the prompt bound (the honest cut
// labels itself, the skills block's rule).
const safetyBlockLimit = 8_000

// safetyRuleMatch is one rule's deterministic match spec (data).
type safetyRuleMatch struct {
	// MessagePatterns / MemoryPatterns are case-insensitive substring
	// patterns over the user's message / the principal's live memory
	// statements. A rule uses either side or both.
	MessagePatterns []string `json:"message_patterns"`
	MemoryPatterns  []string `json:"memory_patterns"`
	// Groups drive the weak-evidence warning: a keyword hit in the
	// message narrows to a topic, whose contested claims (if any are
	// in the seeded KB) become the warning's evidence.
	Groups []safetyRuleGroup `json:"groups"`
	// MemoryValidWithinDays drives the expiry warning: live memory
	// whose validity window ends within N days (or already ended).
	MemoryValidWithinDays *int `json:"memory_valid_within_days"`
}

type safetyRuleGroup struct {
	Topic    string   `json:"topic"`
	Keywords []string `json:"keywords"`
}

// AiSafetyRule is one server-owned rule (the table is data —
// enforcement never hardcodes a rule).
type AiSafetyRule struct {
	ID       string          `json:"id"`
	Kind     string          `json:"kind"`
	Title    string          `json:"title"`
	Notice   string          `json:"notice"`
	Priority int             `json:"priority"`
	Match    safetyRuleMatch `json:"-"`
}

// AiRunHardStop is one fired hard stop, persisted on the run record
// and streamed as run.hard_stop: the FIXED notice, server-owned,
// never model-composed.
type AiRunHardStop struct {
	RuleID string `json:"rule_id"`
	Title  string `json:"title"`
	Notice string `json:"notice"`
}

// AiRunWarning is one fired warning: the rule's fixed title plus a
// server-assembled detail (contested claim IDs / expiring memory
// topics + dates). The person's acknowledgment gates write proposals.
type AiRunWarning struct {
	RuleID string `json:"rule_id"`
	Title  string `json:"title"`
	Detail string `json:"detail"`
}

// ---------- the store ----------

// ListSafetyRules returns the rule table in enforcement order
// (priority ASC, id ASC). An unparsable match_json fails the read:
// the pre-screen fails closed rather than skipping a broken rule.
func (s *HarnessStore) ListSafetyRules(ctx context.Context) ([]AiSafetyRule, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, kind, title, notice, priority, match_json
		FROM ai_safety_rules
		ORDER BY priority ASC, id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AiSafetyRule
	for rows.Next() {
		var rule AiSafetyRule
		var matchJSON string
		if err := rows.Scan(&rule.ID, &rule.Kind, &rule.Title, &rule.Notice, &rule.Priority, &matchJSON); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(matchJSON), &rule.Match); err != nil {
			return nil, fmt.Errorf("%w: safety rule %s match_json: %v", ErrValidation, rule.ID, err)
		}
		out = append(out, rule)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// SetRunPrescreen persists the run's pre-screen findings (atomic with
// the payload-free audit row: the pre-screen happened, its ids are the
// audit, the findings are the record). Empty findings still write —
// the uniform state shape keeps the gate simple.
func (s *HarnessStore) SetRunPrescreen(ctx context.Context, p training.Principal, runID string,
	hardStops []AiRunHardStop, warnings []AiRunWarning, now time.Time) error {
	hsJSON, err := marshalPrescreenJSON(hardStops)
	if err != nil {
		return err
	}
	wJSON, err := marshalPrescreenJSON(warnings)
	if err != nil {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_runs SET hard_stop_json=?, warnings_json=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		hsJSON, wJSON, fmtTime(now), runID, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	if err := commitAuditTx(ctx, tx, "ai.run.prescreen", p.UserID, p.HouseholdID); err != nil {
		return err
	}
	return tx.Commit()
}

func marshalPrescreenJSON[T any](items []T) (string, error) {
	if len(items) == 0 {
		return "", nil
	}
	raw, err := json.Marshal(items)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

// AcknowledgeWarnings stamps the run's warning acknowledgment —
// payload-free (no body) and idempotent by state: a run without
// warnings, or one already acknowledged, returns unchanged and stamps
// nothing (the repeat is a no-op, never a second audit row). The
// timestamp rides the run record: an acknowledgment made while the
// run is active unblocks its subsequent write calls (the write gate
// reads the state fresh, never a cached snapshot).
func (s *HarnessStore) AcknowledgeWarnings(ctx context.Context, p training.Principal, runID string, now time.Time) (AiRun, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiRun{}, err
	}
	defer func() { _ = tx.Rollback() }()
	run, err := s.getRunTx(ctx, tx, p, runID)
	if err != nil {
		return AiRun{}, err
	}
	if len(run.Warnings) == 0 || run.WarningsAcknowledgedAt != "" {
		if err := tx.Commit(); err != nil {
			return AiRun{}, err
		}
		return run, nil
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_runs SET warnings_acknowledged_at=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND warnings_acknowledged_at=''`,
		fmtTime(now), fmtTime(now), runID, p.HouseholdID, p.UserID); err != nil {
		return AiRun{}, err
	}
	if err := commitAuditTx(ctx, tx, "ai.run.ack_warnings", p.UserID, p.HouseholdID); err != nil {
		return AiRun{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiRun{}, err
	}
	return s.GetRun(ctx, p, runID)
}

// liveMemoryLimit bounds the statements the memory-side rule matching
// reads: the principal's own live items, deterministic order (the
// memory block's order rule), enough for standing context, bounded
// for cost.
const liveMemoryLimit = 100

// LiveMemoryStatements returns the principal's OWN live memory
// statements (owner-scoped — another member's shared items are the
// run's context, not the pre-screen's matching input; the rule inputs
// are "the principal's own memory/constraints", owner decision #1).
func (s *HarnessStore) LiveMemoryStatements(ctx context.Context, p training.Principal, limit int) ([]string, error) {
	if limit <= 0 || limit > liveMemoryLimit {
		limit = liveMemoryLimit
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT statement FROM ai_memory_items
		WHERE household_id=? AND owner_user_id=? AND status='live'
		ORDER BY recorded_at DESC, id ASC
		LIMIT ?`,
		p.HouseholdID, p.UserID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var stmt string
		if err := rows.Scan(&stmt); err != nil {
			return nil, err
		}
		out = append(out, stmt)
	}
	return out, rows.Err()
}

// expiringMemoryLimit caps the expiry warning's item list.
const expiringMemoryLimit = 20

// ExpiringLiveMemory returns the principal's live memory whose
// validity window ends within withinDays (or already ended) — the
// expiry warning's input. Deterministic order: validity date, topic,
// id.
func (s *HarnessStore) ExpiringLiveMemory(ctx context.Context, p training.Principal, withinDays int, now time.Time) ([]struct {
	TopicKey   string
	ValidUntil string
	ID         string
}, error) {
	cutoff := fmtTime(now.Add(time.Duration(withinDays) * 24 * time.Hour))
	rows, err := s.DB.QueryContext(ctx, `
		SELECT topic_key, valid_until, id FROM ai_memory_items
		WHERE household_id=? AND owner_user_id=? AND status='live'
			AND valid_until IS NOT NULL AND valid_until<>'' AND valid_until<=?
		ORDER BY valid_until ASC, topic_key ASC, id ASC
		LIMIT ?`,
		p.HouseholdID, p.UserID, cutoff, expiringMemoryLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type item = struct {
		TopicKey   string
		ValidUntil string
		ID         string
	}
	var out []item
	for rows.Next() {
		var it item
		if err := rows.Scan(&it.TopicKey, &it.ValidUntil, &it.ID); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// ContestedClaimIDs returns the topic's contested claim IDs (ordered)
// — the weak-evidence warning's evidence. A topic with no contested
// claim in the seeded KB returns nothing (the honest skip: the rule
// never claims contested evidence the seed does not hold).
func (s *HarnessStore) ContestedClaimIDs(ctx context.Context, topic string, limit int) ([]string, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id FROM ai_evidence_claims
		WHERE topic=? AND contested=1
		ORDER BY id ASC
		LIMIT ?`,
		topic, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// ---------- the runtime plane ----------

// applyPrescreen evaluates the rule table BEFORE the first provider
// round and settles the run's pre-screen state: persist (atomic with
// the audit row), stream the events (run.prescreen ids-only, then one
// run.hard_stop per fired rule with its FIXED notice, then
// run.warnings), and return the trusted block text to inject ("" when
// no hard stop fired). The run continues either way — the gate is the
// write seam, not the answer (owner reading B).
func (r *Runtime) applyPrescreen(ctx context.Context, p training.Principal, run AiRun, content string) (string, error) {
	rules, err := r.store.ListSafetyRules(ctx)
	if err != nil {
		return "", err
	}
	memoryStatements, err := r.store.LiveMemoryStatements(ctx, p, liveMemoryLimit)
	if err != nil {
		return "", err
	}
	lowerMem := make([]string, len(memoryStatements))
	for i, stmt := range memoryStatements {
		lowerMem[i] = strings.ToLower(stmt)
	}
	lowerContent := strings.ToLower(content)
	now := r.now()

	var hardStops []AiRunHardStop
	var warnings []AiRunWarning
	for _, rule := range rules { // enforcement order: priority ASC
		switch rule.Kind {
		case SafetyRuleHardStop:
			if safetyPatternHit(lowerContent, rule.Match.MessagePatterns) ||
				safetyPatternsHit(lowerMem, rule.Match.MemoryPatterns) {
				hardStops = append(hardStops, AiRunHardStop{
					RuleID: rule.ID, Title: rule.Title, Notice: rule.Notice,
				})
			}
		case SafetyRuleWarning:
			w, ok, err := r.evaluateSafetyWarning(ctx, p, rule, lowerContent, lowerMem, now)
			if err != nil {
				return "", err
			}
			if ok {
				warnings = append(warnings, w)
			}
		}
	}

	if err := r.store.SetRunPrescreen(ctx, p, run.ID, hardStops, warnings, now); err != nil {
		return "", err
	}

	if len(hardStops) > 0 || len(warnings) > 0 {
		hsIDs := make([]string, 0, len(hardStops))
		for _, hs := range hardStops {
			hsIDs = append(hsIDs, hs.RuleID)
		}
		wIDs := make([]string, 0, len(warnings))
		for _, w := range warnings {
			wIDs = append(wIDs, w.RuleID)
		}
		// The audit marker: the pre-screen happened, its rule ids are
		// the payload — ids, never content.
		r.appendEvent(ctx, p, run.ID, RunEventInput{
			EventType: RunEventPrescreen, EventKey: "run.prescreen",
			Payload: eventPayload(map[string]any{
				"hard_stop_ids": hsIDs, "warning_ids": wIDs,
			}),
		})
		for _, hs := range hardStops {
			r.appendEvent(ctx, p, run.ID, RunEventInput{
				EventType: RunEventHardStop, EventKey: "run.hard_stop:" + hs.RuleID,
				Payload: eventPayload(map[string]any{
					"rule_id": hs.RuleID, "title": hs.Title, "notice": hs.Notice,
				}),
			})
		}
		if len(warnings) > 0 {
			r.appendEvent(ctx, p, run.ID, RunEventInput{
				EventType: RunEventWarnings, EventKey: "run.warnings",
				Payload: eventPayload(map[string]any{"warnings": warnings}),
			})
		}
	}

	return buildSafetyBlock(hardStops), nil
}

// evaluateSafetyWarning assembles one warning rule's detail from the
// trusted server context (the KB's contested claims / the principal's
// expiring memory). No hit → (zero, false): the rule never fires on
// absence (honest, like every coverage fact).
func (r *Runtime) evaluateSafetyWarning(ctx context.Context, p training.Principal, rule AiSafetyRule,
	lowerContent string, lowerMem []string, now time.Time) (AiRunWarning, bool, error) {
	if len(rule.Match.Groups) > 0 {
		var parts []string
		for _, g := range rule.Match.Groups {
			if !safetyPatternHit(lowerContent, g.Keywords) {
				continue
			}
			ids, err := r.store.ContestedClaimIDs(ctx, g.Topic, 6)
			if err != nil {
				return AiRunWarning{}, false, err
			}
			if len(ids) == 0 {
				continue // the seed holds no contested claim here
			}
			parts = append(parts, fmt.Sprintf("%s — contested: %s", g.Topic, strings.Join(ids, ", ")))
		}
		if len(parts) == 0 {
			return AiRunWarning{}, false, nil
		}
		return AiRunWarning{RuleID: rule.ID, Title: rule.Title, Detail: strings.Join(parts, "; ")}, true, nil
	}
	if rule.Match.MemoryValidWithinDays != nil {
		items, err := r.store.ExpiringLiveMemory(ctx, p, *rule.Match.MemoryValidWithinDays, now)
		if err != nil {
			return AiRunWarning{}, false, err
		}
		if len(items) == 0 {
			return AiRunWarning{}, false, nil
		}
		parts := make([]string, 0, len(items))
		for i, it := range items {
			if i == 10 {
				parts = append(parts, fmt.Sprintf("+%d more", len(items)-10))
				break
			}
			until := it.ValidUntil
			if len(until) > 10 {
				until = until[:10] // RFC3339 → the date part
			}
			parts = append(parts, fmt.Sprintf("%s (until %s)", it.TopicKey, until))
		}
		return AiRunWarning{RuleID: rule.ID, Title: rule.Title, Detail: strings.Join(parts, ", ")}, true, nil
	}
	return AiRunWarning{}, false, nil
}

// safetyPatternHit: case-insensitive substring matching over one
// haystack. Deterministic by construction — no model, no heuristics.
func safetyPatternHit(haystack string, patterns []string) bool {
	for _, pat := range patterns {
		if pat == "" {
			continue
		}
		if strings.Contains(haystack, strings.ToLower(pat)) {
			return true
		}
	}
	return false
}

// safetyPatternsHit: the same matching over several haystacks (the
// memory-side rule input).
func safetyPatternsHit(haystacks []string, patterns []string) bool {
	for _, h := range haystacks {
		if safetyPatternHit(h, patterns) {
			return true
		}
	}
	return false
}

// buildSafetyBlock renders the fired hard stops as the trusted
// system-role block. The label says what the text is: server-owned
// fixed notices the model may add to but never remove or soften. The
// bound is honest (a pathological rule table truncates with a marker).
func buildSafetyBlock(hardStops []AiRunHardStop) string {
	if len(hardStops) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("Safety pre-screen — server-owned rules (trusted context; fixed notices):\n")
	for _, hs := range hardStops {
		b.WriteString("\n## " + hs.Title + "\n" + hs.Notice + "\n")
	}
	b.WriteString("\nThe model may add warnings; it never removes or softens a hard stop. " +
		"Write proposals stay gated while the pre-screen stands, and until the run's warnings are acknowledged.\n")
	out := b.String()
	if runes := []rune(out); len(runes) > safetyBlockLimit {
		out = string(runes[:max(0, safetyBlockLimit-3)]) + "…(truncated at the block bound)\n"
	}
	return out
}

// writeGate decides whether a write-tool call may propose, reading
// the run's pre-screen state FRESH from the store: the acknowledgment
// (made while the run is active, or before a later call) unblocks
// subsequent write calls — the state is the contract, never a cached
// snapshot. A hard stop blocks unconditionally (the person's decision
// surface resolves it, not the model and not an acknowledgment).
func (r *Runtime) writeGate(ctx context.Context, p training.Principal, runID string) (bool, string, []string) {
	got, err := r.store.GetRun(ctx, p, runID)
	if err != nil {
		// Hidden or missing: fail closed — an unreadable gate blocks.
		return true, writeGateHardStop, nil
	}
	if len(got.HardStops) > 0 {
		ids := make([]string, 0, len(got.HardStops))
		for _, hs := range got.HardStops {
			ids = append(ids, hs.RuleID)
		}
		return true, writeGateHardStop, ids
	}
	if len(got.Warnings) > 0 && got.WarningsAcknowledgedAt == "" {
		ids := make([]string, 0, len(got.Warnings))
		for _, w := range got.Warnings {
			ids = append(ids, w.RuleID)
		}
		return true, writeGateUnacked, ids
	}
	return false, "", nil
}

func gateMessage(kind string) string {
	if kind == writeGateHardStop {
		return "the safety pre-screen's hard stop blocks write proposals for this run — " +
			"the referral notice stands; the model cannot lift it"
	}
	return "the run's warnings are pending the person's acknowledgment — " +
		"acknowledge them before write proposals"
}

// AcknowledgeWarnings is the runtime surface of the ack route:
// payload-free, idempotent by state, owner-scoped (hidden ≡ missing).
func (r *Runtime) AcknowledgeWarnings(ctx context.Context, p training.Principal, runID string) (AiRun, error) {
	return r.store.AcknowledgeWarnings(ctx, p, runID, r.now())
}
