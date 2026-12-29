package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"

	"recuerdos/internal/training"
)

// ErrTrainingUnavailable labels the draft gap (no training registry
// wired) distinctly from an empty history.
var ErrTrainingUnavailable = errors.New("ai: training tools unavailable")

// ErrNoTrainingHistory is the honest "nothing to draft from yet" label
// (empty history is never filled narratively).
var ErrNoTrainingHistory = errors.New("ai: no training history to draft from")

// AiPlanDraft is the deterministic pre-confirmation shape (trainer
// architecture §6): the UI may edit every field before the owner
// confirms; confirmation is the only mutation and always carries an
// Idempotency-Key. Source is always "ai" — an AI plan never enters
// training measurements or PR calculations.
type AiPlanDraft struct {
	Source            string                  `json:"source"` // always "ai"
	ProviderClass     string                  `json:"provider_class"`
	Name              string                  `json:"name"`
	Exercises         []training.PlanExercise `json:"exercises"`
	CatalogueLabels   []string                `json:"catalogue_labels"`
	RationaleRefs     []Citation              `json:"rationale_refs"`
	SourceSessionID   string                  `json:"source_session_id,omitempty"`
	SourceSessionName string                  `json:"source_session_name,omitempty"`
}

// DraftPlan composes a deterministic draft from the owner's recent
// training history: it walks the newest sessions (bounded at 5) until
// one yields exercised sets, then seeds one PlanExercise per movement
// with its best reported set (weight first, reps as tiebreak). No model
// composes this; the rationale cites the tools that supplied the data.
// Cardio/totals-only sessions are summary rows — never dropped, they
// just don't seed the draft.
func (s *Service) DraftPlan(ctx context.Context, p training.Principal) (AiPlanDraft, error) {
	if s.training == nil {
		return AiPlanDraft{}, ErrTrainingUnavailable
	}
	listRaw, err := s.training.Execute(ctx, p, "list_workouts", toolArgs(struct {
		Limit int `json:"limit"`
	}{Limit: 20}))
	if err != nil {
		return AiPlanDraft{}, fmt.Errorf("%w: list_workouts failed", err)
	}
	sessions, err := decodeToolData[[]training.Session](listRaw)
	if err != nil {
		return AiPlanDraft{}, err
	}
	if len(sessions) == 0 {
		return AiPlanDraft{}, ErrNoTrainingHistory
	}
	// Deterministic selection: newest start first, id tiebreak.
	sort.SliceStable(sessions, func(i, j int) bool {
		if sessions[i].StartTS != sessions[j].StartTS {
			return sessions[i].StartTS > sessions[j].StartTS
		}
		return sessions[i].ID < sessions[j].ID
	})
	var firstErr error
	tried := 0
	for _, sess := range sessions {
		if tried >= 5 {
			break
		}
		tried++
		// Re-read each session through get_workout so the draft is built
		// from the full normalized detail (summary rows may omit exercises).
		detailRaw, err := s.training.Execute(ctx, p, "get_workout", toolArgs(struct {
			SessionID string `json:"session_id"`
		}{SessionID: sess.ID}))
		if err != nil {
			if firstErr == nil {
				firstErr = fmt.Errorf("%w: get_workout failed", err)
			}
			continue
		}
		full, err := decodeToolData[training.Session](detailRaw)
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		exercises, labels := draftExercises(full)
		if len(exercises) == 0 {
			continue // no exercised sets in this session
		}
		name := "Recent-session draft"
		if full.Title != "" {
			name = "Draft of " + full.Title
		} else if full.LocalDate != nil && *full.LocalDate != "" {
			name = "Draft of " + *full.LocalDate + " session"
		} else {
			name = "Draft of session " + shortID(full.ID)
		}
		return AiPlanDraft{
			Source:          "ai",
			ProviderClass:   string(ClassDeterministic),
			Name:            name,
			Exercises:       exercises,
			CatalogueLabels: labels,
			RationaleRefs: []Citation{
				{Tool: "list_workouts"},
				{Tool: "get_workout", Labels: []string{full.ID}},
			},
			SourceSessionID:   full.ID,
			SourceSessionName: full.Title,
		}, nil
	}
	if firstErr != nil {
		return AiPlanDraft{}, firstErr
	}
	return AiPlanDraft{}, fmt.Errorf("%w: the recent sessions have no exercised sets", ErrNoTrainingHistory)
}

// draftExercises builds one PlanExercise per exercised movement (capped
// at 20), each seeded with its best reported set.
func draftExercises(full training.Session) ([]training.PlanExercise, []string) {
	exercises := []training.PlanExercise{}
	labels := []string{}
	for _, ex := range full.Exercises {
		if len(exercises) >= 20 {
			break
		}
		best := bestSet(ex.Sets)
		if best == nil {
			continue // cardio/totals-only: skipped, never invented
		}
		title := strings.TrimSpace(ex.Name)
		if title == "" {
			title = "Exercise " + ex.ID
		}
		set := training.PlanSet{}
		if best.Reps != nil {
			set.Reps = *best.Reps
		}
		if best.Weight != nil {
			set.Weight = *best.Weight
		}
		id := strings.TrimSpace(ex.ID)
		if id == "" {
			id = slugify(title)
		}
		exercises = append(exercises, training.PlanExercise{
			ID: id, Title: title, Objective: "",
			Sets: []training.PlanSet{set},
		})
		labels = append(labels, title)
	}
	return exercises, labels
}

// bestSet picks the heaviest set (reps as tiebreak); nil when the
// exercise has no sets.
func bestSet(sets []training.Set) *training.Set {
	var best *training.Set
	for i := range sets {
		s := &sets[i]
		if best == nil {
			best = s
			continue
		}
		if setBetter(*s, *best) {
			best = s
		}
	}
	return best
}

func setBetter(a, b training.Set) bool {
	aw, bw := setWeight(a), setWeight(b)
	if aw != bw {
		return aw > bw
	}
	return setReps(a) > setReps(b)
}

func setWeight(s training.Set) float64 {
	if s.Weight != nil {
		return *s.Weight
	}
	return 0
}

func setReps(s training.Set) int {
	if s.Reps != nil {
		return *s.Reps
	}
	return 0
}

// decodeToolData unwraps a {data, completeness} envelope and decodes the
// data payload into T.
func decodeToolData[T any](raw any) (T, error) {
	var out T
	res := splitToolResult("", raw)
	b, err := json.Marshal(res.Data)
	if err != nil {
		return out, err
	}
	if err := json.Unmarshal(b, &out); err != nil {
		return out, fmt.Errorf("%w: unexpected tool payload", ErrValidation)
	}
	return out, nil
}

func shortID(id string) string {
	if len(id) > 8 {
		return id[:8]
	}
	return id
}

func slugify(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	prevDash := false
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
			prevDash = false
		case !prevDash && b.Len() > 0:
			b.WriteRune('-')
			prevDash = true
		}
	}
	out := strings.Trim(b.String(), "-")
	if out == "" {
		return "exercise"
	}
	return out
}

// --- Slice 4 service wrappers (plan record) ---

// EditPlanInput is the owner's edit of a confirmed plan; ExpectedRevision
// is the optimistic-concurrency guard (a stale revision conflicts, never
// silently overwrites — the finance record_conflict pattern).
type EditPlanInput struct {
	Name              string                  `json:"name"`
	Exercises         []training.PlanExercise `json:"exercises"`
	RationaleRefs     []Citation              `json:"rationale_refs,omitempty"`
	CatalogueLabels   []string                `json:"catalogue_labels,omitempty"`
	DerivationVersion int                     `json:"derivation_version,omitempty"`
	ExpectedRevision  int                     `json:"expected_revision"`
}

func (s *Service) ConfirmPlan(ctx context.Context, p training.Principal, in ConfirmPlanInput) (AiPlan, error) {
	if s.plans == nil {
		return AiPlan{}, ErrPlansUnavailable
	}
	return s.plans.Confirm(ctx, p, in, s.now())
}

func (s *Service) ListPlans(ctx context.Context, p training.Principal) ([]AiPlan, error) {
	if s.plans == nil {
		return nil, ErrPlansUnavailable
	}
	return s.plans.List(ctx, p)
}

func (s *Service) GetPlan(ctx context.Context, p training.Principal, id string) (AiPlan, error) {
	if s.plans == nil {
		return AiPlan{}, ErrPlansUnavailable
	}
	return s.plans.Get(ctx, p, id)
}

func (s *Service) EditPlan(ctx context.Context, p training.Principal, id string, in EditPlanInput) (AiPlan, error) {
	if s.plans == nil {
		return AiPlan{}, ErrPlansUnavailable
	}
	return s.plans.Edit(ctx, p, id, in.Name, in.Exercises, in.RationaleRefs,
		in.CatalogueLabels, in.DerivationVersion, in.ExpectedRevision, s.now())
}

func (s *Service) DeletePlan(ctx context.Context, p training.Principal, id string, expectedRevision int) error {
	if s.plans == nil {
		return ErrPlansUnavailable
	}
	return s.plans.Delete(ctx, p, id, expectedRevision, s.now())
}

func (s *Service) Versions(ctx context.Context, p training.Principal, id string) ([]AiPlanVersion, error) {
	if s.plans == nil {
		return nil, ErrPlansUnavailable
	}
	return s.plans.Versions(ctx, p, id)
}

func (s *Service) AddFeedback(ctx context.Context, p training.Principal, planID, body string) (AiPlanFeedback, error) {
	if s.plans == nil {
		return AiPlanFeedback{}, ErrPlansUnavailable
	}
	return s.plans.AddFeedback(ctx, p, planID, body, s.now())
}

func (s *Service) ListFeedback(ctx context.Context, p training.Principal, planID string, limit int) ([]AiPlanFeedback, error) {
	if s.plans == nil {
		return nil, ErrPlansUnavailable
	}
	return s.plans.ListFeedback(ctx, p, planID, limit)
}
