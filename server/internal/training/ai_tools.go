package training

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"recuerdos/internal/opengym"
)

// Tool is a typed, server-side, principal-scoped operation available to the AI
// layer. No tool accepts a principal/user_id/household_id argument: identity is
// always derived server-side (ADR 0012 D8).
type Tool struct {
	Name        string
	Description string
	Run         func(ctx context.Context, args json.RawMessage) (any, error)
}

// ToolRegistry exposes the training tool catalog over Service.
type ToolRegistry struct {
	Service *Service
}

func (r *ToolRegistry) Execute(ctx context.Context, p Principal, name string, args json.RawMessage) (any, error) {
	if p.UserID == "" || p.HouseholdID == "" {
		return nil, ErrUnauthenticated
	}
	// The whole catalog — reads AND the six proposal-gated writes
	// (ADR 0027 M1c; ADR 0021 D3's addendum): the proposal's resolve
	// path is the writes' door inside a harness run; the ask path's
	// router never plans them.
	for _, tool := range r.allTools(p) {
		if tool.Name == name {
			b := args
			if len(b) == 0 {
				b = json.RawMessage(`{}`)
			}
			return tool.Run(ctx, b)
		}
	}
	return nil, fmt.Errorf("%w: unknown tool", ErrValidation)
}

func parseArgs[T any](raw json.RawMessage) (T, error) {
	var out T
	if err := json.Unmarshal(raw, &out); err != nil {
		return out, fmt.Errorf("%w: invalid tool arguments", ErrValidation)
	}
	return out, nil
}

func (r *ToolRegistry) completeness(ctx context.Context, p Principal) map[string]any {
	st, err := r.Service.Status(ctx, p)
	windows, windowErr := r.Service.CoverageWindows(ctx, p)
	unreadable, unreadableErr := r.Service.UnreadableSessionCount(ctx, p)
	return map[string]any{
		"connected":                st.Connected,
		"sync_state":               st.SyncState,
		"last_sync_at":             st.LastSyncAt,
		"covered_windows":          windows,
		"session_count":            st.SessionCount,
		"unreadable_session_count": unreadable,
		"derivation_version":       1,
		"contract_version":         "speediance-cli/a4b5ed2f219f863145c590563d56765b6a052763",
		"timestamp_basis":          "UTC; Speediance account-local timezone is not currently provided by this adapter",
		"metadata_incomplete":      err != nil || windowErr != nil || unreadableErr != nil,
	}
}

func withMeta(data any, meta map[string]any) any {
	return map[string]any{"data": data, "completeness": meta}
}

// allTools builds the full training tool catalog bound to the resolved
// principal: the eleven reads and the six proposal-gated writes (ADR 0027
// M1c; ADR 0021 D3's addendum adds publish_plan). Tools/WriteTools
// partition it; Execute searches the whole set —
// the proposal's resolve path is the writes' door, and the harness
// catalog drift test compares against both halves.
func (r *ToolRegistry) allTools(p Principal) []Tool {
	s := r.Service
	bound := func(fn func(context.Context, json.RawMessage) (any, error)) func(context.Context, json.RawMessage) (any, error) {
		return fn
	}
	tools := []Tool{
		{
			Name:        "list_workouts",
			Description: "List the owner's immutable workout summaries with sync completeness metadata.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				a, err := parseArgs[struct {
					Limit int `json:"limit"`
				}](args)
				if err != nil {
					return nil, err
				}
				rows, err := s.ListSessions(ctx, p, a.Limit)
				if err != nil {
					return nil, err
				}
				meta := r.completeness(ctx, p)
				meta["truncated"] = len(rows) == 200 && meta["session_count"].(int) > len(rows)
				return withMeta(rows, meta), nil
			}),
		},
		{
			Name:        "get_workout",
			Description: "Inspect one workout and its normalized exercises, sets, allowlisted provider-reported fields and annotations; archived raw payloads are excluded.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				a, err := parseArgs[struct {
					SessionID string `json:"session_id"`
				}](args)
				if err != nil || a.SessionID == "" {
					return nil, fmt.Errorf("%w: session_id required", ErrValidation)
				}
				sess, err := s.GetSession(ctx, p, a.SessionID)
				if err != nil {
					return nil, err
				}
				return withMeta(sess, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "compare_periods",
			Description: "Compare reported session counts, duration and calories across UTC date windows; account-local timezone is not available in the provider payload.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				var req struct {
					FromA string `json:"from_a"`
					ToA   string `json:"to_a"`
					FromB string `json:"from_b"`
					ToB   string `json:"to_b"`
				}
				if err := json.Unmarshal(args, &req); err != nil {
					return nil, fmt.Errorf("%w: invalid tool arguments", ErrValidation)
				}
				parseRange := func(from, to string) (int64, int64, error) {
					f, err := time.Parse(time.DateOnly, from)
					if err != nil {
						return 0, 0, ErrValidation
					}
					t, err := time.Parse(time.DateOnly, to)
					if err != nil || t.Before(f) {
						return 0, 0, ErrValidation
					}
					return f.UTC().Unix(), t.AddDate(0, 0, 1).UTC().Unix(), nil
				}
				fromA, toA, err := parseRange(req.FromA, req.ToA)
				if err != nil {
					return nil, err
				}
				fromB, toB, err := parseRange(req.FromB, req.ToB)
				if err != nil {
					return nil, err
				}
				a, err := s.AggregateUTCPeriod(ctx, p, fromA, toA)
				if err != nil {
					return nil, err
				}
				b, err := s.AggregateUTCPeriod(ctx, p, fromB, toB)
				if err != nil {
					return nil, err
				}
				return withMeta(map[string]any{"period_a": a, "period_b": b}, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "exercise_progression",
			Description: "Report dated sets and reported loads for a named exercise across the owner's history.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				a, err := parseArgs[struct {
					Exercise string `json:"exercise"`
				}](args)
				if err != nil || strings.TrimSpace(a.Exercise) == "" {
					return nil, fmt.Errorf("%w: exercise name required", ErrValidation)
				}
				all, err := s.ListSessions(ctx, p, 200)
				if err != nil {
					return nil, err
				}
				type entry struct {
					Date       string                     `json:"date_utc"`
					SessionID  string                     `json:"session_id"`
					ExerciseID string                     `json:"exercise_id"`
					Name       string                     `json:"name"`
					Sets       []Set                      `json:"sets"`
					Provider   map[string]json.RawMessage `json:"provider_reported,omitempty"`
				}
				var out []entry
				for _, row := range all {
					full, err := s.GetSession(ctx, p, row.ID)
					if err != nil {
						continue
					}
					date := sessionUTCDate(full.StartTS)
					for _, ex := range full.Exercises {
						if !strings.Contains(strings.ToLower(ex.Name), strings.ToLower(a.Exercise)) {
							continue
						}
						e := entry{Date: date, SessionID: full.ID, ExerciseID: ex.ID, Name: ex.Name, Provider: ex.ProviderReported}
						for _, st := range ex.Sets {
							e.Sets = append(e.Sets, st)
						}
						out = append(out, e)
					}
				}
				meta := r.completeness(ctx, p)
				meta["truncated"] = len(all) == 200 && meta["session_count"].(int) > len(all)
				return withMeta(out, meta), nil
			}),
		},
		{
			Name:        "weekly_summary",
			Description: "Summarize weekly training frequency, reported volume and consistency.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				all, err := s.ListSessions(ctx, p, 200)
				if err != nil {
					return nil, err
				}
				byWeek := map[string]map[string]any{}
				for _, sess := range all {
					date := sessionUTCDate(sess.StartTS)
					if date == "" {
						continue
					}
					week := isoWeek(date)
					b, ok := byWeek[week]
					if !ok {
						b = map[string]any{"week": week, "sessions": 0, "duration_secs": int64(0), "calories": int64(0)}
						byWeek[week] = b
					}
					b["sessions"] = b["sessions"].(int) + 1
					b["duration_secs"] = b["duration_secs"].(int64) + sess.DurationSecs
					b["calories"] = b["calories"].(int64) + sess.Calories
				}
				meta := r.completeness(ctx, p)
				meta["truncated"] = len(all) == 200 && meta["session_count"].(int) > len(all)
				return withMeta(byWeek, meta), nil
			}),
		},
		{
			Name:        "list_plans",
			Description: "List the owner's Recuerdos training plans and their published state.",
			Run: bound(func(ctx context.Context, _ json.RawMessage) (any, error) {
				rows, err := s.ListPlans(ctx, p)
				if err != nil {
					return nil, err
				}
				return withMeta(rows, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "list_exercises",
			Description: "List exercise names and IDs from the linked account's cloud catalogue for authoring a future plan.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				rows, err := s.Library(ctx, p)
				if err != nil {
					return nil, err
				}
				return withMeta(rows, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "find_similar_exercises",
			Description: "Rank the app's exercise library for candidates similar to one named exercise (shared muscles, equipment, body part, category); the owner's logged history marks each candidate. Read-only: no remote write.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				a, err := parseArgs[struct {
					Exercise  string `json:"exercise"`
					Equipment string `json:"equipment,omitempty"`
					BodyPart  string `json:"body_part,omitempty"`
					Category  string `json:"category,omitempty"`
					Limit     int    `json:"limit,omitempty"`
				}](args)
				if err != nil || strings.TrimSpace(a.Exercise) == "" {
					return nil, fmt.Errorf("%w: exercise name or id required", ErrValidation)
				}
				// The ranking is the embedded library's own (opengym's
				// deterministic M2 surface); the owner-scoped derivation
				// is the logged-history mark below.
				res := opengym.FindSimilarExercises(opengym.SimilarQuery{
					Reference: a.Exercise, Equipment: a.Equipment,
					BodyPart: a.BodyPart, Category: a.Category, Limit: a.Limit,
				})
				// Bounded like exercise_progression's scan: the owner's
				// sessions mark the candidates (exercise name → the last
				// UTC date it was performed). The rows themselves are the
				// global library — the same for every principal; the marks
				// are not.
				lastBy := map[string]string{}
				all, err := s.ListSessions(ctx, p, 200)
				if err != nil {
					return nil, err
				}
				for _, row := range all {
					full, err := s.GetSession(ctx, p, row.ID)
					if err != nil {
						continue
					}
					date := sessionUTCDate(full.StartTS)
					if date == "" {
						continue
					}
					for _, ex := range full.Exercises {
						key := strings.ToLower(strings.TrimSpace(ex.Name))
						if key == "" {
							continue
						}
						if cur, ok := lastBy[key]; !ok || date > cur {
							lastBy[key] = date
						}
					}
				}
				orNil := func(v string) any {
					if v == "" {
						return nil
					}
					return v
				}
				orNilSlice := func(v []string) any {
					if len(v) == 0 {
						return nil
					}
					return v
				}
				candidates := make([]map[string]any, 0, len(res.Candidates))
				for _, c := range res.Candidates {
					last := lastBy[strings.ToLower(strings.TrimSpace(c.Name))]
					candidates = append(candidates, map[string]any{
						"id": c.ID, "name": c.Name,
						"body_part":         orNil(c.BodyPart),
						"target":            orNil(c.Target),
						"equipment":         orNil(c.Equipment),
						"machine_group":     orNil(c.MachineGroup),
						"category":          orNil(c.Category),
						"primary_muscles":   orNilSlice(c.PrimaryMuscles),
						"secondary_muscles": orNilSlice(c.SecondaryMuscles),
						"muscle_groups":     orNilSlice(c.MuscleGroups),
						"classic":           c.Classic,
						"logged_by_owner":   last != "",
						"last_performed":    orNil(last),
					})
				}
				var anchor any
				if res.AnchorID != "" {
					anchor = map[string]any{"id": res.AnchorID, "name": res.AnchorName}
				}
				meta := r.completeness(ctx, p)
				meta["truncated"] = len(all) == 200 && meta["session_count"].(int) > len(all)
				return withMeta(map[string]any{
					"matched_by": orNil(res.MatchedBy),
					"anchor":     anchor,
					"candidates": candidates,
					"total":      res.Total,
				}, meta), nil
			}),
		},
		{
			Name:        "list_plan_versions",
			Description: "Inspect prior immutable revisions of one owner-scoped training plan.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				a, err := parseArgs[struct {
					PlanID string `json:"plan_id"`
				}](args)
				if err != nil || a.PlanID == "" {
					return nil, fmt.Errorf("%w: plan_id required", ErrValidation)
				}
				rows, err := s.ListPlanVersions(ctx, p, a.PlanID)
				if err != nil {
					return nil, err
				}
				return withMeta(rows, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "create_plan",
			Description: "Create a future workout plan in Recuerdos (local only until explicitly published).",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				pl, err := parseArgs[Plan](args)
				if err != nil {
					return nil, err
				}
				pl.Source = "ai"
				created, err := s.CreatePlan(ctx, p, pl)
				if err != nil {
					return nil, err
				}
				return withMeta(created, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "update_plan",
			Description: "Edit a future workout plan in Recuerdos with a revision guard; never modifies completed history.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				var req struct {
					PlanID    string         `json:"plan_id"`
					Revision  int            `json:"revision"`
					Name      string         `json:"name"`
					Exercises []PlanExercise `json:"exercises"`
				}
				if err := json.Unmarshal(args, &req); err != nil {
					return nil, fmt.Errorf("%w: invalid tool arguments", ErrValidation)
				}
				updated, err := s.UpdatePlan(ctx, p, req.PlanID,
					Plan{Name: req.Name, Exercises: req.Exercises}, req.Revision)
				if err != nil {
					return nil, err
				}
				return withMeta(updated, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "replace_exercise",
			Description: "Replace one exercise in a future plan while preserving set count, rest and intended training objective.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				var req struct {
					PlanID        string       `json:"plan_id"`
					Revision      int          `json:"revision"`
					ExerciseIndex int          `json:"exercise_index"`
					Replacement   PlanExercise `json:"replacement"`
				}
				if err := json.Unmarshal(args, &req); err != nil {
					return nil, fmt.Errorf("%w: invalid tool arguments", ErrValidation)
				}
				pl, err := s.GetPlan(ctx, p, req.PlanID)
				if err != nil {
					return nil, err
				}
				if req.ExerciseIndex < 0 || req.ExerciseIndex >= len(pl.Exercises) || len(req.Replacement.Sets) == 0 {
					return nil, fmt.Errorf("%w: invalid exercise index or replacement", ErrValidation)
				}
				old := pl.Exercises[req.ExerciseIndex]
				replacement := req.Replacement
				if replacement.Title == "" {
					replacement.Title = old.Title
				}
				if replacement.Objective == "" {
					replacement.Objective = old.Objective
				}
				for i := range replacement.Sets {
					if i < len(old.Sets) {
						if replacement.Sets[i].Rest == nil {
							replacement.Sets[i].Rest = old.Sets[i].Rest
						}
						if replacement.Sets[i].Mode == nil {
							replacement.Sets[i].Mode = old.Sets[i].Mode
						}
					}
				}
				pl.Exercises[req.ExerciseIndex] = replacement
				updated, err := s.UpdatePlan(ctx, p, req.PlanID, pl, req.Revision)
				if err != nil {
					return nil, err
				}
				return withMeta(map[string]any{"plan": updated, "replaced": old}, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "list_preferences",
			Description: "Read the owner's structured exercise restrictions and equipment context.",
			Run: bound(func(ctx context.Context, _ json.RawMessage) (any, error) {
				rows, err := s.ListPreferences(ctx, p)
				if err != nil {
					return nil, err
				}
				return withMeta(rows, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "set_preference",
			Description: "Persist a structured exercise restriction, equipment note or preference for future plan adaptation.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				var req struct {
					Kind    string `json:"kind"`
					Subject string `json:"subject"`
					Value   string `json:"value"`
				}
				if err := json.Unmarshal(args, &req); err != nil {
					return nil, fmt.Errorf("%w: invalid tool arguments", ErrValidation)
				}
				pref, err := s.SetPreference(ctx, p, req.Kind, req.Subject, req.Value)
				if err != nil {
					return nil, err
				}
				return withMeta(pref, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "annotate_session",
			Description: "Attach a user-owned note to an immutable completed workout.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				var req struct {
					SessionID string `json:"session_id"`
					Body      string `json:"body"`
				}
				if err := json.Unmarshal(args, &req); err != nil {
					return nil, fmt.Errorf("%w: invalid tool arguments", ErrValidation)
				}
				a, err := s.AnnotateSession(ctx, p, req.SessionID, req.Body)
				if err != nil {
					return nil, err
				}
				return withMeta(a, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "preview_plan_publish",
			Description: "Preview the exact provider payload for an explicitly authorized future-plan publication; this tool performs no remote write.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				var req struct {
					PlanID string `json:"plan_id"`
					Date   string `json:"date"`
				}
				if err := json.Unmarshal(args, &req); err != nil {
					return nil, fmt.Errorf("%w: invalid tool arguments", ErrValidation)
				}
				prev, err := s.PublishPreview(ctx, p, req.PlanID, req.Date)
				if err != nil {
					return nil, err
				}
				return withMeta(prev, r.completeness(ctx, p)), nil
			}),
		},
		{
			Name:        "publish_plan",
			Description: "Publish a future plan as a Speediance custom training template, guarded by the plan's expected revision; create-only — remote template edit/delete stays deferred pending provider checks. Proposal-gated: only the person's confirmation on the proposal card executes it.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				var req struct {
					PlanID   string `json:"plan_id"`
					Revision int    `json:"revision"`
					Date     string `json:"date"`
				}
				if err := json.Unmarshal(args, &req); err != nil {
					return nil, fmt.Errorf("%w: invalid tool arguments", ErrValidation)
				}
				if strings.TrimSpace(req.PlanID) == "" {
					return nil, fmt.Errorf("%w: plan_id required", ErrValidation)
				}
				if req.Revision < 1 {
					return nil, fmt.Errorf("%w: revision required (the plan's expected revision)", ErrValidation)
				}
				// The proposal gate IS D3's explicit authorization
				// (ADR 0021 D3's addendum): a write tool executes only
				// through the resolve path, after the person's decision
				// on the card — hence authorized=true here. M13's rules
				// ride Publish itself: the attempt is persisted before
				// the remote call, an unknown outcome blocks retries,
				// and the revision guard refuses a plan that moved since
				// the preview (the write's own honest conflict text).
				res, err := s.Publish(ctx, p, req.PlanID, strings.TrimSpace(req.Date), req.Revision, true)
				if err != nil {
					return nil, err
				}
				return withMeta(res, r.completeness(ctx, p)), nil
			}),
		},
	}
	// This registry is an AI-facing capability boundary, not a convenience
	// wrapper around every Service method. The positive-allowlist posture
	// is unchanged: adding a tool never silently grants write capability.
	// M1c (ADR 0027, ADR 0026 S5b seam) is the reviewed
	// proposal-and-confirmation design the writes waited for: they join
	// the catalog proposal-gated — a write call inside a run becomes a
	// proposal change, and only the person's decision executes it.
	return tools
}

// Tools returns the read-only allowlist (the M1a harness catalog and the
// ask path's execution surface): every tool whose positive allowlist
// entry is a read.
func (r *ToolRegistry) Tools(p Principal) []Tool {
	readOnly := map[string]bool{
		"list_workouts": true, "get_workout": true, "compare_periods": true,
		"exercise_progression": true, "weekly_summary": true, "list_plans": true,
		"list_exercises": true, "find_similar_exercises": true,
		"list_plan_versions": true, "list_preferences": true,
		"preview_plan_publish": true,
	}
	all := r.allTools(p)
	out := make([]Tool, 0, len(readOnly))
	for _, tool := range all {
		if readOnly[tool.Name] {
			out = append(out, tool)
		}
	}
	return out
}

// WriteTools returns the six proposal-gated training writes (ADR 0027
// M1c; ADR 0021 D3's addendum adds publish_plan): cataloged in the
// harness, never executed inside a run — the resolve path executes them
// on the person's decision, through Execute.
func (r *ToolRegistry) WriteTools(p Principal) []Tool {
	writes := map[string]bool{
		"create_plan": true, "update_plan": true, "replace_exercise": true,
		"set_preference": true, "annotate_session": true, "publish_plan": true,
	}
	all := r.allTools(p)
	out := make([]Tool, 0, len(writes))
	for _, tool := range all {
		if writes[tool.Name] {
			out = append(out, tool)
		}
	}
	return out
}

func isoWeek(date string) string {
	// ISO week key is derived from the local date string only (no timezone drift).
	t, err := parseLocalDate(date)
	if err != nil {
		return date
	}
	y, w := t.ISOWeek()
	return fmt.Sprintf("%04d-W%02d", y, w)
}

func sessionUTCDate(startTS int64) string {
	if startTS <= 0 {
		return ""
	}
	if startTS > 1_000_000_000_000 {
		startTS /= 1000
	}
	return time.Unix(startTS, 0).UTC().Format(time.DateOnly)
}

func parseLocalDate(s string) (time.Time, error) {
	return time.Parse(time.DateOnly, s)
}
