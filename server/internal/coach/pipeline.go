// pipeline.go — from a payload to a validated proposal, or a classified
// failure (ported from api/coach/core/pipeline.js).
//
// This is the loop the job runner owns: the same prompt, the same transport
// classification, the same parser, the same validator, and the same single
// repair round. Two copies of this loop would be two places for "what the
// model is allowed to say" to disagree, and the validator is the security
// boundary of the feature.
//
// Nothing here touches a file, a clock or an environment: the caller
// supplies the provider, the payload and the budget, and gets back an
// Attempt.
package coach

import (
	"context"
)

// PipelineOptions is one job's execution context.
type PipelineOptions struct {
	Provider  Provider
	Kind      string
	Payload   map[string]any
	MaxTokens int
}

// Attempt is the loop's answer.
type Attempt struct {
	OK       bool
	NoChange bool
	Reading  string
	// Kind overrides the job's kind: an ask whose answer is a plan or a
	// change-set waits as that kind.
	Kind   string
	Result *Proposal

	ErrorClass ErrorClass
	Detail     string
	// Repairable: the answer was fixable and the loop has not spent its one
	// repair round yet.
	Repairable bool
	Errors     []string
	Raw        string
}

// ClassToolarge / ClassUnusable: the job-level failure classes (the
// payload is bigger than any real training history makes; the answer could
// not be used even after repair).
const (
	ClassToolarge ErrorClass = "toolarge"
	ClassUnusable ErrorClass = "unusable"
)

// RunPipeline: one attempt, then one repair round if the answer was
// fixable (FR-48). Two failures is a provider problem, not a prompting
// problem, and a retry loop against a paid API is a bad way to find out.
func RunPipeline(ctx context.Context, opts PipelineOptions) *Attempt {
	attempt := attemptOnce(ctx, opts, nil)
	if !attempt.OK && attempt.Repairable {
		attempt = attemptOnce(ctx, opts, &RepairInput{Previous: attempt.Raw, Errors: attempt.Errors})
	}
	return attempt
}

func attemptOnce(ctx context.Context, opts PipelineOptions, repair *RepairInput) *Attempt {
	parts, err := BuildPromptParts(opts.Kind, opts.Payload, repair)
	if err != nil {
		return &Attempt{ErrorClass: ClassUnusable, Detail: err.Error()}
	}
	completion, callErr := opts.Provider.Complete(ctx, CompletionRequest{
		System:    parts.System,
		User:      parts.User,
		Schema:    SchemaFor(parts.Task),
		MaxTokens: opts.MaxTokens,
	})
	if callErr != nil {
		class, detail := classifyComplete(callErr)
		return &Attempt{ErrorClass: class, Detail: detail}
	}

	parsed := ExtractJSON(completion.Text)
	if parsed.Error != "" {
		return &Attempt{Repairable: repair == nil, Errors: []string{parsed.Error}, Raw: completion.Text, ErrorClass: ClassUnusable}
	}
	if !ContractOK(parsed.Value) {
		return &Attempt{Repairable: repair == nil, Errors: []string{"coach_contract must be 1"}, Raw: completion.Text, ErrorClass: ClassUnusable}
	}

	// Everything above is transport: did the provider answer, is there a
	// JSON object in what it said, does it claim the contract this build
	// speaks. None of it has judged whether the contents are safe to act
	// on — validate.go's turn, and its errors join the parse failures on
	// the same one repair round.
	ctxVals := validatorContext(opts.Payload)
	payload := opts.Payload
	var checked CheckResult
	switch parts.Task {
	case "review":
		checked = ValidateReview(parsed.Value, dmap(payload["plan"]), ctxVals)
	case "debrief":
		checked = ValidateDebrief(parsed.Value)
	case "ask":
		checked = ValidateAsk(parsed.Value, payload, ctxVals)
	case "adapt":
		checked = ValidateAdapt(parsed.Value, dmap(payload["today"]), ctxVals)
	default:
		{
			answer := parsed.Value
			// A revision answered as a review-style change list (#471) is laid
			// onto the plan it revises when every change can be placed
			// exactly, and then judged as the plan it now is.
			if previous := dmap(payload["refine"]); previous != nil {
				if prevPlan := dmap(previous["previous"]); prevPlan != nil && IsChangeList(parsed.Value) {
					if laid := ChangesOntoPlan(prevPlan, parsed.Value); laid != nil {
						answer = laid
					}
				}
			}
			checked = ValidatePlan(answer, ctxVals)
		}
	}

	if !checked.OK {
		return &Attempt{Repairable: repair == nil, Errors: checked.Errors, Raw: completion.Text, ErrorClass: ClassUnusable}
	}
	if checked.NoChange {
		return &Attempt{OK: true, NoChange: true, Reading: checked.Reading}
	}
	result := checked.Proposal
	if result == nil && checked.Bundle != nil {
		result = &Proposal{Bundle: checked.Bundle, Summary: checked.Bundle.Summary}
	}
	kind := ""
	if checked.Kind != "" && checked.Kind != opts.Kind {
		kind = checked.Kind
	}
	return &Attempt{OK: true, Kind: kind, Result: result}
}

// validatorContext derives the validator's context from the payload: the
// person's own exercises (flagged custom in the library slice), the
// equipment answers, the offered ids and the creation caps.
func validatorContext(payload map[string]any) ValCtx {
	out := ValCtx{CustomNames: map[string]string{}, Offered: map[string]bool{}}
	customIDs := []string{}
	for _, e := range dlist(payload["library"]) {
		em := dmap(e)
		if em == nil {
			continue
		}
		id := strOf(em["id"])
		if id == "" {
			continue
		}
		out.Offered[id] = true
		if custom, _ := em["custom"].(bool); custom {
			customIDs = append(customIDs, id)
			if n, ok := em["n"].(string); ok && n != "" {
				out.CustomNames[id] = n
			}
		}
	}
	out.CustomIDs = customIDs
	if profile := dmap(payload["coachProfile"]); profile != nil {
		for _, e := range dlist(profile["equipment"]) {
			if s, ok := e.(string); ok && s != "" {
				out.Equipment = append(out.Equipment, s)
			}
		}
		if days, ok := dins(profile["daysPerWeek"], 1, 7); ok {
			out.DaysPerWeek = days
		}
	}
	if nd, ok := payload["noDumbbells"].(bool); ok {
		out.NoDumbbells = nd
	}
	for _, m := range dlist(payload["machines"]) {
		if s, ok := m.(string); ok {
			out.Machines = append(out.Machines, s)
		}
	}
	if history := dmap(payload["history"]); history != nil {
		for _, w := range dlist(history["workingWeights"]) {
			wm := dmap(w)
			if wm == nil {
				continue
			}
			best, _ := dnumf(wm["best"])
			out.WorkingWeights = append(out.WorkingWeights, WorkingWeight{ID: strOf(wm["id"]), Best: best})
		}
	}
	return out
}
