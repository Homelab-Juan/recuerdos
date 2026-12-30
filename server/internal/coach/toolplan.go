// toolplan.go — ADR 0026 S5b: the coach's half of the tool-plan loop.
//
// The AI foundation (internal/ai) plans openGym tool calls: reads execute
// in the answer path; writes become a ToolProposal — a pending change
// list (toolplan.go there). This file is the seam's other half:
//
//   - NewToolPlanSink: the sink the foundation saves through — the plan
//     rides the coach record's pending slot (the S4 proposal door), the
//     displaced pending riding along on Prev until it is read. No coach
//     Enabled/consent gate: the ask route is the foundation's, and the
//     provider-less e2e boot must exercise the full loop (ask → pending
//     slot → card → resolve).
//   - applyToolPlan: the Resolve "toolplan" branch — the accepted calls
//     execute in order through the Service's ToolWriter, each with its
//     idempotency key injected into the args.
//
// Why an adapter and not a direct call: the foundation must not import
// the coach (the coach imports the foundation), so ai owns the
// ToolPlanSink interface and this package implements it.
package coach

import (
	"context"
	"encoding/json"
	"errors"

	"recuerdos/internal/ai"
	"recuerdos/internal/training"
)

// NewToolPlanSink returns the ToolPlanSink the AI foundation saves its
// tool plans through: one adapter over the service's store.
func NewToolPlanSink(s *Service) ai.ToolPlanSink {
	return &toolPlanSink{svc: s}
}

type toolPlanSink struct{ svc *Service }

// SaveToolPlan stores the plan as the record's pending proposal, kind
// "toolplan": the proposal card renders it, Resolve decides it. A pending
// that was waiting for a decision is displaced but not lost — it rides
// along on Prev and comes back when this plan settles (waitingProposal).
//
// The plan carries no expiry: a write the person was asked about waits
// for them, like the ask proposals' own question — the fourteen-day
// window is the job pipeline's, not the foundation's.
func (t *toolPlanSink) SaveToolPlan(ctx context.Context, p training.Principal, plan ai.ToolProposal) error {
	cp := Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}
	s := t.svc
	rec, err := s.store.read(ctx, cp)
	if err != nil {
		return err
	}
	now := s.now()
	nowMS := fmtMs(now)
	if rec.Pending != nil && rec.Pending.ExpiresAt != 0 && rec.Pending.ExpiresAt < nowMS {
		rec = s.archiveExpired(ctx, cp, rec, nowMS)
	}
	id := plan.ID
	if id == "" {
		// Defensive: the card's resolve names the proposal it is about;
		// a plan without an id still needs one to be decidable.
		id = newJobID()
	}
	pending := &Proposal{
		ID:        id,
		Kind:      "toolplan",
		CreatedAt: nowMS,
		ExpiresAt: 0,
		Summary:   plan.Question,
		ToolCalls: plan.Changes,
	}
	if rec.Pending != nil {
		if prev := waitingProposal(rec.Pending, nowMS); prev != nil {
			pending.Prev, _ = json.Marshal(prev)
		}
	}
	rec.Pending = pending
	return s.store.write(ctx, cp, rec, now)
}

// applyToolPlan executes the accepted tool calls of a settled toolplan,
// in order, through the openGym tool writer. The first error stops the
// run: the pending stands and the decision can be retried — the write
// path's own guards (logWorkout's content dedupe, the routine tools'
// revision contract) make re-running the earlier calls safe. A call
// whose PAYLOAD says nothing was saved (saved:false — a name collision,
// a delete without its explicit yes, a stale expected_revision) stops
// the run the same way, as a ToolStopError carrying the payload's own
// honest text: the write tools signal "nothing was saved" as a payload,
// never as an error, and counting such a call applied would settle the
// card with a lie (xhigh review of 6cb016ed, finding 1). There is no
// undo snapshot for a toolplan: the ring reverts coach change-sets, and
// a logged workout is "what happened" — the same argument the apply
// layer already makes for the debrief.
func (s *Service) applyToolPlan(ctx context.Context, p Principal, pending *Proposal, req ResolveRequest) (int, int, error) {
	if s.ToolWriter == nil {
		return 0, 0, errors.New("the openGym tool writer is not wired on this instance; the proposal cannot be applied yet")
	}
	accepted := make(map[string]bool, len(req.Accepted))
	for _, id := range req.Accepted {
		accepted[id] = true
	}
	applied := 0
	for _, call := range pending.ToolCalls {
		if !accepted[call.ID] {
			continue
		}
		args, err := ai.InjectIdempotencyKey(call.Args, call.IdempotencyKey)
		if err != nil {
			return applied, len(req.Rejected), err
		}
		res, err := s.ToolWriter.Execute(ctx, p, call.Tool, args)
		if err != nil {
			return applied, len(req.Rejected), err
		}
		if msg, stopped := toolSavedNothing(call.Tool, res); stopped {
			return applied, len(req.Rejected), &ToolStopError{Tool: call.Tool, Message: msg}
		}
		applied++
	}
	return applied, len(req.Rejected), nil
}

// ToolStopError is a toolplan run's typed stop: an accepted call
// executed, but the write tool's payload said NOTHING was saved
// (saved:false). The run stops there and the pending stands — the
// decision can be retried with settled arguments — and the resolve
// handler surfaces Message (the payload's own honest text) instead of
// the fixed internal error.
type ToolStopError struct {
	Tool    string
	Message string
}

func (e *ToolStopError) Error() string {
	return "toolplan call " + e.Tool + " saved nothing: " + e.Message
}

// toolSavedNothing reads one Execute payload: ok when the write tool
// answered saved:false — the openGym tools' "nothing was saved" signal.
// The stop message is the payload's own: its `message` when it carries
// one (the conflict/confirmation lines), else the first problem's text,
// else the `next` guidance, else the dry-run or bare fallback. The
// payload round-trips through JSON so every problem shape reads one way
// — the handlers build them as logProblem structs in one path and plain
// maps in another, and this package cannot name the former.
func toolSavedNothing(tool string, res any) (string, bool) {
	m, ok := res.(map[string]any)
	if !ok {
		return "", false
	}
	// The registry's Execute wraps the handler's payload in a
	// {data, completeness} envelope — the saved:false lives under data.
	// A bare payload (the test writers') reads as-is.
	if data, ok := m["data"].(map[string]any); ok {
		m = data
	}
	saved, isBool := m["saved"].(bool)
	if !isBool || saved {
		return "", false
	}
	raw, err := json.Marshal(m)
	if err != nil {
		return "the tool saved nothing", true // an unreadable payload is still a stop
	}
	var gen map[string]any
	if json.Unmarshal(raw, &gen) != nil {
		return "the tool saved nothing", true
	}
	if msg, ok := gen["message"].(string); ok && msg != "" {
		return msg, true
	}
	if probs, ok := gen["problems"].([]any); ok {
		for _, item := range probs {
			pm, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if text, ok := pm["problem"].(string); ok && text != "" {
				return text, true
			}
		}
	}
	if next, ok := gen["next"].(string); ok && next != "" {
		return next, true
	}
	if dry, ok := gen["dry_run"].(bool); ok && dry {
		return tool + " was planned as a dry run — it shows what would save, and saves nothing", true
	}
	return tool + " saved nothing", true
}
