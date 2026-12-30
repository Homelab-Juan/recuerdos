// proposal.go — the typed pending proposal: what the job pipeline stores,
// what the proposal-card feed answers and what the apply layer consumes.
// One shape end to end (ADR 0026 D4: the proposal-card UX is built first —
// it carries most of their value).
package coach

import (
	"bytes"
	"encoding/json"

	"recuerdos/internal/ai"
)

// Proposal is one pending proposal, whichever kind it is. Kind
// discriminates the populated fields:
//
//	review    Summary, Evidence, Changes, Notes
//	create    Bundle, Summary (iteration carries a revision's number)
//	debrief   Summary, Score, Highlights, Watch, NextTime, Workout
//	ask       Answer, Actions
//	adapt     Summary, Changes (flat per-change fields), Focus, ActiveID
//	toolplan  Summary, ToolCalls (ADR 0026 S5b: the AI foundation's
//	          planned openGym writes, waiting for the same decision door)
//
// PlanHash is the fingerprint the plan sat at when the proposal was
// computed; PlanMoved and each change's Status are computed against the
// live document on read (markStale), never stored.
type Proposal struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	CreatedAt int64  `json:"createdAt"`
	ExpiresAt int64  `json:"expiresAt"`

	PlanHash  string `json:"planHash,omitempty"`
	Iteration int    `json:"iteration,omitempty"`
	Trigger   string `json:"trigger,omitempty"` // "scheduled" when nobody asked for it
	From      string `json:"from,omitempty"`    // an ask that turned into a plan/change-set

	// review / create / adapt
	Summary  string    `json:"summary,omitempty"`
	Evidence *Evidence `json:"evidence,omitempty"`
	Changes  []Change  `json:"changes,omitempty"`
	Notes    []string  `json:"notes,omitempty"`

	// toolplan: the planned openGym tool calls (S5b). Resolve executes
	// the accepted ones through the Service's ToolWriter, each with its
	// idempotency key injected into the args.
	ToolCalls []ai.ProposedTool `json:"toolCalls,omitempty"`

	// create
	Bundle *PlanBundle `json:"bundle,omitempty"`

	// debrief
	Score      *int         `json:"score,omitempty"`
	Highlights []string     `json:"highlights,omitempty"`
	Watch      []string     `json:"watch,omitempty"`
	NextTime   []string     `json:"nextTime,omitempty"`
	Workout    *WorkoutMeta `json:"workout,omitempty"`

	// ask
	Answer  string   `json:"answer,omitempty"`
	Actions []Action `json:"actions,omitempty"`

	// adapt
	Focus    *AdaptFocus `json:"focus,omitempty"`
	ActiveID string      `json:"activeId,omitempty"`

	// The proposal an ask/adapt question was asked beside: it rides along
	// until it is read, and comes back once it is (pending.js
	// waitingProposal). Stored as the raw previous pending document.
	Prev json.RawMessage `json:"prev,omitempty"`

	// Computed on read, never stored:
	PlanMoved bool `json:"planMoved,omitempty"`
}

// Evidence is what a review read (clamped: it is stored verbatim in the
// decision record).
type Evidence struct {
	From     *string `json:"from"`
	To       *string `json:"to"`
	Sessions *int    `json:"sessions"`
}

// ChangeTarget names what a review change is about.
type ChangeTarget struct {
	RoutineID   string `json:"routineId,omitempty"`
	ExID        string `json:"exId,omitempty"`
	Weekday     *int   `json:"weekday,omitempty"`
	ProgrammeID string `json:"programmeId,omitempty"`
}

// Change is one proposed change. Review changes carry Target/Before/After;
// adapt changes carry the flat fields (a provider that closes every object
// can still write each of them). Status is computed on read: "proposed" or
// "stale".
type Change struct {
	ID          string          `json:"id"`
	Type        string          `json:"type"`
	Target      ChangeTarget    `json:"target"`
	Before      json.RawMessage `json:"before"`
	After       json.RawMessage `json:"after"`
	Why         string          `json:"why"`
	RoutineName string          `json:"routineName,omitempty"`
	Status      string          `json:"status,omitempty"`

	// adapt-kind flat fields:
	Entry  *int     `json:"entry,omitempty"`
	ExID   string   `json:"exId,omitempty"`
	Name   string   `json:"name,omitempty"`
	To     string   `json:"to,omitempty"`
	ToName string   `json:"toName,omitempty"`
	Sets   *int     `json:"sets,omitempty"`
	Reps   *int     `json:"reps,omitempty"`
	Sec    *int     `json:"sec,omitempty"`
	Weight *float64 `json:"weight,omitempty"`
	Pct    *int     `json:"pct,omitempty"`
	Place  string   `json:"place,omitempty"`
	Rest   *int     `json:"rest,omitempty"`
}

// AdaptFocus is an adapt job's exercise and why it needs a rethink.
type AdaptFocus struct {
	Entry  int    `json:"entry"`
	ExID   string `json:"exId"`
	Name   any    `json:"name"`
	Reason string `json:"reason"`
}

// ActionItem is one exercise of a routine action or a one-off workout.
type ActionItem struct {
	ID     string   `json:"id"`
	Sets   int      `json:"sets"`
	Mode   string   `json:"mode"`
	Reps   *int     `json:"reps,omitempty"`
	Sec    *int     `json:"sec,omitempty"`
	Weight *float64 `json:"weight,omitempty"`
}

// Action is one thing the coach may do from the chat (ask-actions.js).
// None of them writes anything: each becomes a preview the person confirms.
type Action struct {
	Type      string       `json:"type"`
	Name      string       `json:"name,omitempty"`
	RoutineID string       `json:"routineId,omitempty"`
	ExID      string       `json:"exId,omitempty"`
	To        string       `json:"to,omitempty"`
	LibraryID string       `json:"libraryId,omitempty"`
	Text      string       `json:"text,omitempty"`
	Why       string       `json:"why,omitempty"`
	BP        string       `json:"bp,omitempty"`
	Mode      string       `json:"mode,omitempty"`
	Day       *int         `json:"day,omitempty"`
	Sets      *int         `json:"sets,omitempty"`
	Reps      *int         `json:"reps,omitempty"`
	Sec       *int         `json:"sec,omitempty"`
	Items     []ActionItem `json:"items,omitempty"`
	Title     string       `json:"title,omitempty"`
}

// PlanBundle is a created plan: exactly what mergePlan consumes.
type PlanBundle struct {
	OpengymPlan int               `json:"opengym_plan"`
	Name        string            `json:"name"`
	Summary     string            `json:"summary"`
	BasedOn     string            `json:"basedOn"`
	Week        map[string]string `json:"week"`
	Routines    []BundleRoutine   `json:"routines"`
	CustomEx    []BundleCustomEx  `json:"customEx"`
}

// BundleRoutine is one routine of a created plan.
type BundleRoutine struct {
	ID    string           `json:"id"`
	Name  string           `json:"name"`
	Emoji string           `json:"emoji"`
	Prog  string           `json:"prog,omitempty"`
	Why   string           `json:"why,omitempty"`
	Ex    []map[string]any `json:"ex"`
}

// BundleCustomEx is the coach's own exercise, with the same gate as a plan
// file's custom exercise (validate.js customMeta).
type BundleCustomEx struct {
	ID          string   `json:"id"`
	N           string   `json:"n"`
	BP          string   `json:"bp"`
	Desc        string   `json:"desc,omitempty"`
	EQ          string   `json:"eq,omitempty"`
	Primaries   []string `json:"primaries,omitempty"`
	Secondaries []string `json:"secondaries,omitempty"`
	MV          int      `json:"mv,omitempty"`
	Aliases     []string `json:"aliases,omitempty"`
}

// RawAfter decodes a change's After into v (a small struct per type), with
// json.Number fidelity.
func (c Change) RawAfter(v any) bool {
	if len(c.After) == 0 {
		return false
	}
	dec := json.NewDecoder(bytes.NewReader(c.After))
	dec.UseNumber()
	return dec.Decode(v) == nil
}

// RawBefore decodes a change's Before into v.
func (c Change) RawBefore(v any) bool {
	if len(c.Before) == 0 {
		return false
	}
	dec := json.NewDecoder(bytes.NewReader(c.Before))
	dec.UseNumber()
	return dec.Decode(v) == nil
}
