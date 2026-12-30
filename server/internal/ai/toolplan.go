// toolplan.go — ADR 0026 S5b: the router's openGym write calls become a
// proposal (a pending change list) instead of an applied write. The design
// pass lives here (the docs are the parent's):
//
//	intent            tool            kind   scope      on ask
//	----------------  --------------  -----  ---------  ---------------------------
//	workout_log       list_workouts   read   T-summary  executes immediately
//	log_workout       log_workout     write  T-detail   proposal, not applied
//	create_routine    create_routine  write  T-detail   proposal, not applied
//	update_routine    update_routine  write  T-detail   proposal, not applied
//	delete_routine    delete_routine  write  T-detail   proposal, not applied
//	create_exercise   create_exercise write  T-detail   proposal, not applied
//	log_bodyweight    log_bodyweight  write  T-detail   proposal, not applied
//
// Write intent names mirror their tool names; workout_log is the read
// intent over the same surface ("what did I log" → list_workouts, the
// bounded summary scope). The other twelve openGym reads stay
// model/MCP-facing: the registry ships the whole catalog — the
// orchestrator owns the exposure decision, not the registry (S5a).
//
// Idempotency (AGENTS §7): every planned write carries a stable key — the
// sha256 fingerprint of tool + canonical args — so re-planning the same
// request yields the same key, and the key is injected into the args at
// apply time. The write path's own guards do the actual deduping
// (logWorkout's content dedupe, the routine tools' revision contract);
// the key names the intent for the record. Proposal-level idempotency is
// the coach Resolve's pending-ID guard: a second resolve of a settled
// proposal is a no-op.
package ai

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// openGymWrites is the write half of the openGym catalog: the six tools a
// planned call becomes a proposal for. The map is pinned against the real
// registry's Write tags by the tests (registry exposure), so the two
// halves cannot drift silently.
var openGymWrites = map[string]bool{
	"log_workout":     true,
	"create_routine":  true,
	"update_routine":  true,
	"delete_routine":  true,
	"create_exercise": true,
	"log_bodyweight":  true,
}

// isOpenGymWrite classifies one tool call's tool as a write. The
// classification is a catalog fact (the registry's Write tags), never a
// per-call or per-principal decision.
func isOpenGymWrite(name string) bool { return openGymWrites[name] }

// openGymWriteVerbs is the short label each write tool earns on the
// proposal card ("Log a workout", …): the card's line, not the model's
// instruction — the registry's Description is the model-facing text and
// far too long for a card row.
var openGymWriteVerbs = map[string]string{
	"log_workout":     "Log a workout",
	"create_routine":  "Create a routine",
	"update_routine":  "Update a routine",
	"delete_routine":  "Delete a routine",
	"create_exercise": "Add an exercise",
	"log_bodyweight":  "Log a weigh-in",
}

// harnessWriteVerbs is the short label each harness write tool earns on
// the proposal card (ADR 0027 M1c; ADR 0028 M3): the same card-line rule
// as the ask path's openGymWriteVerbs — the registry's Description is the
// model-facing text and far too long for a card row. openGymWriteVerbs
// stays for the ask path; these name the proposal-gated training writes
// (harnessTrainingWrites) and the memory plane's capture_memory.
var harnessWriteVerbs = map[string]string{
	"create_plan":      "Create a plan",
	"update_plan":      "Update a plan",
	"replace_exercise": "Replace an exercise",
	"set_preference":   "Set a preference",
	"annotate_session": "Annotate a session",
	"publish_plan":     "Publish a plan",
	"capture_memory":   "Capture a memory",
}

// ProposedTool is one planned write call (the ask path's openGym writes
// and the harness's six proposal-gated training writes, ADR 0027 M1c —
// publish_plan joins per ADR 0021 D3's addendum):
// what the proposal card asks the person to confirm, and what the
// resolve executes on their yes. Args are the canonicalised tool
// arguments (sorted keys, number fidelity — the fingerprint basis);
// IdempotencyKey is stable across re-plans of the same request;
// Description is the card's line.
type ProposedTool struct {
	ID             string          `json:"id"`
	Tool           string          `json:"tool"`
	Args           json.RawMessage `json:"args,omitempty"`
	IdempotencyKey string          `json:"idempotencyKey,omitempty"`
	Description    string          `json:"description,omitempty"`
}

// ToolProposal is the pending change list one ask produced: the writes
// that waited for the person's decision. It rides the ask response
// (proposal) and the coach record's pending slot (the S4 proposal door);
// the coach's ToolPlanSink adapter is the seam between the two.
type ToolProposal struct {
	ID        string         `json:"id"`
	Intent    string         `json:"intent"`
	Question  string         `json:"question"`
	CreatedAt time.Time      `json:"createdAt"`
	Changes   []ProposedTool `json:"changes"`
}

// ToolPlanSink persists a tool plan where the decision door can reach it
// (the coach record's pending slot). coach.NewToolPlanSink satisfies it;
// the interface lives here because ai must not import coach — the coach
// imports the foundation, never the other way round.
type ToolPlanSink interface {
	SaveToolPlan(ctx context.Context, p training.Principal, plan ToolProposal) error
}

// newToolProposal builds the proposal for a plan's openGym write calls,
// in the plan's order. Every call carries its stable idempotency key and
// its card line.
func newToolProposal(plan RoutePlan, question string, writeCalls []ToolCall, now time.Time) *ToolProposal {
	out := &ToolProposal{
		ID:        newID(),
		Intent:    string(plan.Intent),
		Question:  cutRunes(question, 500),
		CreatedAt: now.UTC(),
		Changes:   make([]ProposedTool, 0, len(writeCalls)),
	}
	for _, call := range writeCalls {
		args := canonicalizeArgs(call.Args)
		out.Changes = append(out.Changes, ProposedTool{
			ID:             newID(),
			Tool:           call.Name,
			Args:           args,
			IdempotencyKey: toolFingerprint(call.Name, args),
			Description:    describeProposedTool(call.Name),
		})
	}
	return out
}

// splitOpenGymWrites splits a plan's tool calls into the openGym writes
// (they become the proposal) and everything else (it executes in the
// answer path). Order is preserved within each half; the split is by tool
// name — the registry's Write tags — so a model- or user-supplied domain
// never decides it alone.
func splitOpenGymWrites(tools []ToolCall) (writes, reads []ToolCall) {
	for _, call := range tools {
		if call.Domain == "opengym" && isOpenGymWrite(call.Name) {
			writes = append(writes, call)
		} else {
			reads = append(reads, call)
		}
	}
	return writes, reads
}

// toolFingerprint is the stable idempotency key of one planned call:
// sha256 over the tool name and its canonical args. Re-planning the same
// request yields the same key (AGENTS §7); different args yield a
// different key.
func toolFingerprint(tool string, args json.RawMessage) string {
	sum := sha256.Sum256([]byte(tool + "\x00" + string(canonicalizeArgs(args))))
	return hex.EncodeToString(sum[:])
}

// InjectIdempotencyKey merges the key into the args at apply time (the
// coach's resolve path calls it). The write handlers ignore unknown
// params — their own content/revision contracts guard the mutation — so
// the key rides for the record and for any future dedupe store.
func InjectIdempotencyKey(args json.RawMessage, key string) (json.RawMessage, error) {
	var m map[string]any
	if len(args) > 0 {
		dec := json.NewDecoder(bytes.NewReader(args))
		dec.UseNumber()
		if err := dec.Decode(&m); err != nil {
			return nil, fmt.Errorf("ai: tool args are not a JSON object: %w", err)
		}
	}
	if m == nil {
		m = map[string]any{}
	}
	m["idempotency_key"] = key
	b, err := json.Marshal(m)
	if err != nil {
		return nil, err
	}
	return b, nil
}

// canonicalizeArgs renders args as a canonical JSON object — sorted keys
// (encoding/json's map ordering), json.Number fidelity — the fingerprint
// basis. Unparsable args pass through as-is (defensive: the router
// validates before planning).
func canonicalizeArgs(raw json.RawMessage) json.RawMessage {
	if len(raw) == 0 {
		return json.RawMessage("{}")
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if dec.Decode(&v) != nil {
		return raw
	}
	b, err := json.Marshal(v)
	if err != nil {
		return raw
	}
	return b
}

// describeProposedTool is the card's line for one planned call: the short
// verb, bounded. An unknown tool names itself — honest, never a wrong
// guess (the changeLine rule). The ask path's openGym verbs come first;
// the harness's write verbs (M1c) second — the two sets name disjoint
// tools, so the order is documentation, not precedence.
func describeProposedTool(tool string) string {
	if v, ok := openGymWriteVerbs[tool]; ok && v != "" {
		return v
	}
	if v, ok := harnessWriteVerbs[tool]; ok && v != "" {
		return v
	}
	return cutRunes(tool, 80)
}

// proposalAnswer is the deterministic answer line of a write-only plan:
// the provider is not asked and the consent gate is not consulted — the
// proposal is the answer until the person decides. pendingSaved says
// whether the plan reached the decision door: when it did not (no sink
// wired, or the save failed), the answer labels the degradation instead
// of claiming a card is waiting (xhigh review of 6cb016ed, finding 5a) —
// the proposal rides the answer itself either way.
func proposalAnswer(p ToolProposal, pendingSaved bool) string {
	descs := make([]string, 0, len(p.Changes))
	for _, c := range p.Changes {
		descs = append(descs, describeProposedTool(c.Tool))
	}
	if pendingSaved {
		return "Waiting for your confirmation — " + strings.Join(descs, "; ") + "."
	}
	return "Ready when you are — " + strings.Join(descs, "; ") +
		". No card is waiting: the confirmation could not be saved on this instance, so the proposal rides this answer."
}

// cutRunes bounds a string to at most n runes (the ai package's own; the
// coach package keeps its own). The ellipsis is the honest "there is more"
// marker the card vocabulary already uses.
func cutRunes(s string, n int) string {
	if n <= 0 {
		return ""
	}
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}
