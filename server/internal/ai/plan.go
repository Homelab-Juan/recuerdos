package ai

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// Plan domain errors (mirroring the finance vocabulary).
var (
	ErrPlanNotFound      = errors.New("ai: plan not found")
	ErrIdempotencyKeyReq = errors.New("ai: Idempotency-Key required")
	ErrIdempotencyReuse  = errors.New("ai: idempotency key reused with a different payload")
	ErrPlansUnavailable  = errors.New("ai: plans unavailable")
)

// PlanConflictError carries the current revision for the 409 details
// (the finance record_conflict pattern — never silent LWW).
type PlanConflictError struct {
	CurrentRevision int
}

func (e *PlanConflictError) Error() string {
	return fmt.Sprintf("ai: plan is at revision %d", e.CurrentRevision)
}

// AiPlan is the household record of one AI-drafted, owner-confirmed
// plan (DOMAIN_MODEL §5.3 generalisation; ADR 0022 D4 keeps the record
// in Recuerdos while openGym's Coach owns the training UI).
type AiPlan struct {
	ID            string                  `json:"id"`
	Name          string                  `json:"name"`
	Source        string                  `json:"source"`
	ProviderClass string                  `json:"provider_class"`
	ModelID       string                  `json:"model_id,omitempty"`
	Status        string                  `json:"status"`
	Revision      int                     `json:"revision"`
	Deleted       bool                    `json:"-"`
	CreatedAt     time.Time               `json:"created_at"`
	UpdatedAt     time.Time               `json:"updated_at"`
	AcceptedAt    *time.Time              `json:"accepted_at,omitempty"`
	Exercises     []training.PlanExercise `json:"exercises"`
}

// AiPlanVersion is one immutable version of a plan.
type AiPlanVersion struct {
	Revision          int                     `json:"revision"`
	Name              string                  `json:"name"`
	Exercises         []training.PlanExercise `json:"exercises"`
	RationaleRefs     []Citation              `json:"rationale_refs"`
	CatalogueLabels   []string                `json:"catalogue_labels"`
	DerivationVersion int                     `json:"derivation_version"`
	CreatedBy         string                  `json:"created_by"`
	CreatedAt         time.Time               `json:"created_at"`
}

// AiPlanFeedback is owner feedback linked to a plan (§6.1: the owner
// may log execution/feedback against it).
type AiPlanFeedback struct {
	ID        string    `json:"id"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"created_at"`
}

// ConfirmPlanInput is the owner-confirmed mutation (§6.1: normal
// session+CSRF+Origin+Idempotency-Key path; the model never mutates).
type ConfirmPlanInput struct {
	Name              string                  `json:"name"`
	Exercises         []training.PlanExercise `json:"exercises"`
	RationaleRefs     []Citation              `json:"rationale_refs,omitempty"`
	CatalogueLabels   []string                `json:"catalogue_labels,omitempty"`
	ProviderClass     string                  `json:"provider_class,omitempty"`
	ModelID           string                  `json:"model_id,omitempty"`
	PromptRef         string                  `json:"prompt_ref,omitempty"`
	DerivationVersion int                     `json:"derivation_version,omitempty"`
	IdempotencyKey    string                  `json:"-"`
}

// PlanStore persists ai_workout_plans + versions + feedback + the
// confirm idempotency record (migration 00014).
type PlanStore struct{ DB *sql.DB }

const planConfirmOperation = "ai.plan.confirm"

func fingerprintPlan(in ConfirmPlanInput) string {
	h := sha256.New()
	_, _ = fmt.Fprintf(h, "%s\x00%d\x00", in.Name, in.DerivationVersion)
	b, _ := json.Marshal(in.Exercises)
	_, _ = h.Write(b)
	_, _ = h.Write([]byte{0})
	b, _ = json.Marshal(in.RationaleRefs)
	_, _ = h.Write(b)
	_, _ = h.Write([]byte{0})
	b, _ = json.Marshal(in.CatalogueLabels)
	_, _ = h.Write(b)
	return hex.EncodeToString(h.Sum(nil))
}

func (s *PlanStore) idemLookup(ctx context.Context, ex interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, userID, operation, key string) (fingerprint, resultID string, found bool, err error) {
	err = ex.QueryRowContext(ctx, `
		SELECT fingerprint, result_id FROM ai_idempotency
		WHERE principal_user_id=? AND operation=? AND idem_key=?`,
		userID, operation, key).Scan(&fingerprint, &resultID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", false, nil
	}
	if err != nil {
		return "", "", false, err
	}
	return fingerprint, resultID, true, nil
}

func (s *PlanStore) idemInsert(ctx context.Context, ex interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}, userID, operation, key, fp, resultID string, now time.Time) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO ai_idempotency (principal_user_id, operation, idem_key, fingerprint, result_id, created_at)
		VALUES (?,?,?,?,?,?)`,
		userID, operation, key, fp, resultID, fmtTime(now))
	return err
}

// Confirm persists an owner-confirmed plan atomically: the idempotency
// record, the plan (status accepted) and version 1 (immutable) + a
// payload-free audit row, all in one transaction. A replayed key with
// the same fingerprint returns the original plan; a different payload
// is a conflict.
func (s *PlanStore) Confirm(ctx context.Context, p training.Principal, in ConfirmPlanInput, now time.Time) (AiPlan, error) {
	if strings.TrimSpace(in.IdempotencyKey) == "" {
		return AiPlan{}, ErrIdempotencyKeyReq
	}
	if err := validatePlanContent(in.Name, in.Exercises); err != nil {
		return AiPlan{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiPlan{}, err
	}
	defer func() { _ = tx.Rollback() }()

	fp := fingerprintPlan(in)
	prevFP, prevID, found, err := s.idemLookup(ctx, tx, p.UserID, planConfirmOperation, in.IdempotencyKey)
	if err != nil {
		return AiPlan{}, err
	}
	if found {
		if prevFP != fp {
			return AiPlan{}, ErrIdempotencyReuse
		}
		plan, err := s.getPlanTx(ctx, tx, p, prevID)
		if err != nil {
			return AiPlan{}, err
		}
		if err := tx.Commit(); err != nil {
			return AiPlan{}, err
		}
		return plan, nil
	}

	planID := newID()
	versionID := newID()
	providerClass := in.ProviderClass
	if providerClass == "" {
		providerClass = string(ClassDeterministic)
	}
	exerciseJSON, err := json.Marshal(in.Exercises)
	if err != nil {
		return AiPlan{}, err
	}
	rationaleJSON, err := json.Marshal(orEmpty(in.RationaleRefs))
	if err != nil {
		return AiPlan{}, err
	}
	labelsJSON, err := json.Marshal(orEmpty(in.CatalogueLabels))
	if err != nil {
		return AiPlan{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_workout_plans (id, household_id, owner_user_id, name, source,
			provider_class, model_id, prompt_ref, status, revision,
			created_at, updated_at, accepted_at)
		VALUES (?,?,?,?,'ai',?,?,?, 'accepted', 1, ?, ?, ?)`,
		planID, p.HouseholdID, p.UserID, strings.TrimSpace(in.Name),
		providerClass, in.ModelID, nullString(in.PromptRef),
		fmtTime(now), fmtTime(now), fmtTime(now)); err != nil {
		return AiPlan{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_workout_plan_versions (id, household_id, owner_user_id, plan_id,
			revision, name, plan_json, rationale_refs, derivation_version,
			catalogue_labels, created_by, created_at)
		VALUES (?,?,?,?,1,?,?,?,?,?,?,?)`,
		versionID, p.HouseholdID, p.UserID, planID,
		strings.TrimSpace(in.Name), string(exerciseJSON), string(rationaleJSON),
		in.DerivationVersion, string(labelsJSON), p.UserID, fmtTime(now)); err != nil {
		return AiPlan{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO audit_events (id,event_type,actor_user_id,subject_user_id,household_id,details,created_at)
		VALUES (?,?,?,?,?,'{}',?)`,
		newID(), "ai.plan.confirm", p.UserID, p.UserID, p.HouseholdID, fmtTime(now)); err != nil {
		return AiPlan{}, err
	}
	if err := s.idemInsert(ctx, tx, p.UserID, planConfirmOperation, in.IdempotencyKey, fp, planID, now); err != nil {
		return AiPlan{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiPlan{}, err
	}
	return s.Get(ctx, p, planID)
}

// Edit creates a new immutable version under a revision guard (the
// finance optimistic-concurrency pattern): a stale expected revision is
// an explicit conflict, never a silent overwrite.
func (s *PlanStore) Edit(ctx context.Context, p training.Principal, id, name string,
	exercises []training.PlanExercise, rationale []Citation, labels []string,
	derivationVersion, expectedRevision int, now time.Time) (AiPlan, error) {
	if err := validatePlanContent(name, exercises); err != nil {
		return AiPlan{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return AiPlan{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var current int
	var status string
	err = tx.QueryRowContext(ctx, `
		SELECT revision, status FROM ai_workout_plans
		WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL`,
		id, p.HouseholdID, p.UserID).Scan(&current, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return AiPlan{}, ErrPlanNotFound
	}
	if err != nil {
		return AiPlan{}, err
	}
	if current != expectedRevision {
		return AiPlan{}, &PlanConflictError{CurrentRevision: current}
	}
	if status != "accepted" && status != "draft" {
		return AiPlan{}, &PlanConflictError{CurrentRevision: current}
	}
	newRevision := current + 1
	exerciseJSON, err := json.Marshal(exercises)
	if err != nil {
		return AiPlan{}, err
	}
	rationaleJSON, err := json.Marshal(orEmpty(rationale))
	if err != nil {
		return AiPlan{}, err
	}
	labelsJSON, err := json.Marshal(orEmpty(labels))
	if err != nil {
		return AiPlan{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO ai_workout_plan_versions (id, household_id, owner_user_id, plan_id,
			revision, name, plan_json, rationale_refs, derivation_version,
			catalogue_labels, created_by, created_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
		newID(), p.HouseholdID, p.UserID, id, newRevision, strings.TrimSpace(name),
		string(exerciseJSON), string(rationaleJSON), derivationVersion,
		string(labelsJSON), p.UserID, fmtTime(now)); err != nil {
		return AiPlan{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE ai_workout_plans SET name=?, revision=?, updated_at=? WHERE id=?`,
		strings.TrimSpace(name), newRevision, fmtTime(now), id); err != nil {
		return AiPlan{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO audit_events (id,event_type,actor_user_id,subject_user_id,household_id,details,created_at)
		VALUES (?,?,?,?,?,'{}',?)`,
		newID(), "ai.plan.edit", p.UserID, p.UserID, p.HouseholdID, fmtTime(now)); err != nil {
		return AiPlan{}, err
	}
	if err := tx.Commit(); err != nil {
		return AiPlan{}, err
	}
	return s.Get(ctx, p, id)
}

func (s *PlanStore) List(ctx context.Context, p training.Principal) ([]AiPlan, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id FROM ai_workout_plans
		WHERE household_id=? AND owner_user_id=? AND deleted_at IS NULL
		ORDER BY updated_at DESC, id ASC`, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []AiPlan
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, id := range ids {
		plan, err := s.Get(ctx, p, id)
		if err != nil {
			return nil, err
		}
		out = append(out, plan)
	}
	return out, nil
}

func (s *PlanStore) Get(ctx context.Context, p training.Principal, id string) (AiPlan, error) {
	return s.getPlanTx(ctx, s.DB, p, id)
}

func (s *PlanStore) getPlanTx(ctx context.Context, ex interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, p training.Principal, id string) (AiPlan, error) {
	var plan AiPlan
	var accepted, deleted sql.NullString
	var created, updated string
	err := ex.QueryRowContext(ctx, `
		SELECT id, name, source, provider_class, model_id, status, revision,
			created_at, updated_at, accepted_at, deleted_at
		FROM ai_workout_plans
		WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL`,
		id, p.HouseholdID, p.UserID).Scan(
		&plan.ID, &plan.Name, &plan.Source, &plan.ProviderClass, &plan.ModelID,
		&plan.Status, &plan.Revision, &created, &updated, &accepted, &deleted)
	if errors.Is(err, sql.ErrNoRows) {
		return AiPlan{}, ErrPlanNotFound
	}
	if err != nil {
		return AiPlan{}, err
	}
	plan.CreatedAt = parseTime(created)
	plan.UpdatedAt = parseTime(updated)
	if accepted.Valid && strings.TrimSpace(accepted.String) != "" {
		t := parseTime(accepted.String)
		plan.AcceptedAt = &t
	}
	_ = deleted
	plan.Exercises, err = s.exercisesForRevision(ctx, ex, p, id, plan.Revision)
	if err != nil {
		return AiPlan{}, err
	}
	return plan, nil
}

func (s *PlanStore) exercisesForRevision(ctx context.Context, ex interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, p training.Principal, planID string, revision int) ([]training.PlanExercise, error) {
	rows, err := ex.QueryContext(ctx, `
		SELECT plan_json FROM ai_workout_plan_versions
		WHERE plan_id=? AND household_id=? AND owner_user_id=? AND revision=?`,
		planID, p.HouseholdID, p.UserID, revision)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var raw string
	if rows.Next() {
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
	} else if err := rows.Err(); err != nil {
		return nil, err
	} else {
		return []training.PlanExercise{}, nil
	}
	var out []training.PlanExercise
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil, err
	}
	if out == nil {
		out = []training.PlanExercise{}
	}
	return out, nil
}

func (s *PlanStore) Versions(ctx context.Context, p training.Principal, id string) ([]AiPlanVersion, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT v.revision, v.name, v.plan_json, v.rationale_refs, v.catalogue_labels,
			v.derivation_version, v.created_by, v.created_at
		FROM ai_workout_plan_versions v
		JOIN ai_workout_plans pl ON pl.id=v.plan_id AND pl.household_id=v.household_id
			AND pl.owner_user_id=v.owner_user_id
		WHERE v.plan_id=? AND v.household_id=? AND v.owner_user_id=? AND pl.deleted_at IS NULL
		ORDER BY v.revision DESC`, id, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []AiPlanVersion
	for rows.Next() {
		var v AiPlanVersion
		var planJSON, rationaleJSON, labelsJSON, created string
		if err := rows.Scan(&v.Revision, &v.Name, &planJSON, &rationaleJSON,
			&labelsJSON, &v.DerivationVersion, &v.CreatedBy, &created); err != nil {
			return nil, err
		}
		v.CreatedAt = parseTime(created)
		if err := json.Unmarshal([]byte(planJSON), &v.Exercises); err != nil {
			return nil, err
		}
		if v.Exercises == nil {
			v.Exercises = []training.PlanExercise{}
		}
		_ = json.Unmarshal([]byte(rationaleJSON), &v.RationaleRefs)
		if v.RationaleRefs == nil {
			v.RationaleRefs = []Citation{}
		}
		_ = json.Unmarshal([]byte(labelsJSON), &v.CatalogueLabels)
		if v.CatalogueLabels == nil {
			v.CatalogueLabels = []string{}
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// Delete soft-tombstones a plan under a revision guard (hidden ≡
// missing afterwards; versions/feedback cascade with the plan row kept
// but excluded from lists).
func (s *PlanStore) Delete(ctx context.Context, p training.Principal, id string, expectedRevision int, now time.Time) error {
	res, err := s.DB.ExecContext(ctx, `
		UPDATE ai_workout_plans SET deleted_at=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL AND revision=?`,
		fmtTime(now), fmtTime(now), id, p.HouseholdID, p.UserID, expectedRevision)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		// Distinguish not-found from revision conflict for an honest 404/409.
		var current int
		err := s.DB.QueryRowContext(ctx, `
			SELECT revision FROM ai_workout_plans
			WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL`,
			id, p.HouseholdID, p.UserID).Scan(&current)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrPlanNotFound
		}
		if err != nil {
			return err
		}
		return &PlanConflictError{CurrentRevision: current}
	}
	_, err = s.DB.ExecContext(ctx, `
		INSERT INTO audit_events (id,event_type,actor_user_id,subject_user_id,household_id,details,created_at)
		VALUES (?,?,?,?,?,'{}',?)`,
		newID(), "ai.plan.delete", p.UserID, p.UserID, p.HouseholdID, fmtTime(now))
	return err
}

func (s *PlanStore) AddFeedback(ctx context.Context, p training.Principal, planID, body string, now time.Time) (AiPlanFeedback, error) {
	body = strings.TrimSpace(body)
	if body == "" || len(body) > 2000 {
		return AiPlanFeedback{}, fmt.Errorf("%w: feedback must be 1..2000 characters", ErrValidation)
	}
	var exists int
	err := s.DB.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM ai_workout_plans
		WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL`,
		planID, p.HouseholdID, p.UserID).Scan(&exists)
	if err != nil {
		return AiPlanFeedback{}, err
	}
	if exists == 0 {
		return AiPlanFeedback{}, ErrPlanNotFound
	}
	id := newID()
	if _, err := s.DB.ExecContext(ctx, `
		INSERT INTO ai_plan_feedback (id, household_id, owner_user_id, plan_id, body, created_at)
		VALUES (?,?,?,?,?,?)`,
		id, p.HouseholdID, p.UserID, planID, body, fmtTime(now)); err != nil {
		return AiPlanFeedback{}, err
	}
	return AiPlanFeedback{ID: id, Body: body, CreatedAt: now.UTC()}, nil
}

func (s *PlanStore) ListFeedback(ctx context.Context, p training.Principal, planID string, limit int) ([]AiPlanFeedback, error) {
	if limit <= 0 || limit > 50 {
		limit = 50
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT f.id, f.body, f.created_at
		FROM ai_plan_feedback f
		JOIN ai_workout_plans pl ON pl.id=f.plan_id AND pl.household_id=f.household_id
			AND pl.owner_user_id=f.owner_user_id
		WHERE f.plan_id=? AND f.household_id=? AND f.owner_user_id=? AND pl.deleted_at IS NULL
		ORDER BY f.created_at DESC, f.id DESC LIMIT ?`,
		planID, p.HouseholdID, p.UserID, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []AiPlanFeedback
	for rows.Next() {
		var f AiPlanFeedback
		var created string
		if err := rows.Scan(&f.ID, &f.Body, &created); err != nil {
			return nil, err
		}
		f.CreatedAt = parseTime(created)
		out = append(out, f)
	}
	return out, rows.Err()
}

func validatePlanContent(name string, exercises []training.PlanExercise) error {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 200 {
		return fmt.Errorf("%w: plan name must be 1..200 characters", ErrValidation)
	}
	if len(exercises) == 0 || len(exercises) > 100 {
		return fmt.Errorf("%w: a plan needs 1..100 exercises", ErrValidation)
	}
	for _, ex := range exercises {
		if strings.TrimSpace(ex.Title) == "" || len(ex.Sets) == 0 || len(ex.Sets) > 100 {
			return fmt.Errorf("%w: each exercise needs a title and 1..100 sets", ErrValidation)
		}
	}
	return nil
}

func orEmpty[T any](in []T) []T {
	if in == nil {
		return []T{}
	}
	return in
}

func nullString(s string) any {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	return s
}
