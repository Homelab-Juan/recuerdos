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
// revision contract) make re-running the earlier calls safe. There is no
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
		if _, err := s.ToolWriter.Execute(ctx, p, call.Tool, args); err != nil {
			return applied, len(req.Rejected), err
		}
		applied++
	}
	return applied, len(req.Rejected), nil
}
