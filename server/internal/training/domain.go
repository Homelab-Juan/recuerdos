package training

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type detailPayload struct {
	TrainingID int64           `json:"training_id"`
	Kind       string          `json:"kind"`
	Info       json.RawMessage `json:"info"`
	Detail     json.RawMessage `json:"detail"`
}

// storeDetail archives the verbatim detail payload and normalizes exercises and
// sets without discarding unrecognized provider fields.
func (s *Service) storeDetail(ctx context.Context, p Principal, connectionID string, trainingID int64, raw []byte) error {
	if !s.connectionOwnedAndActive(ctx, p, connectionID) {
		return ErrNotConnected
	}
	var dp detailPayload
	if err := json.Unmarshal(raw, &dp); err != nil {
		return fmt.Errorf("%w: malformed detail response", ErrAPI)
	}
	disposition := "stored"
	if dp.Kind == "" || len(dp.Detail) == 0 || string(dp.Detail) == "null" || string(dp.Detail) == "[]" {
		disposition = "unreadable"
	}
	var sessionID string
	if err := s.DB.QueryRowContext(ctx, `
		SELECT id FROM training_sessions
		WHERE household_id=? AND owner_user_id=? AND connection_id=? AND external_id=?`,
		p.HouseholdID, p.UserID, connectionID, strconv.FormatInt(trainingID, 10)).Scan(&sessionID); err != nil {
		return err
	}
	hash := sha256Hex(raw)
	now := fmtTime(s.now())
	var existingHash string
	if err := s.DB.QueryRowContext(ctx, `
		SELECT sha256 FROM training_raw_payloads WHERE session_id=? AND kind='detail'
		AND household_id=? AND owner_user_id=?`, sessionID, p.HouseholdID, p.UserID).Scan(&existingHash); err == nil && existingHash == hash {
		_, err := s.DB.ExecContext(ctx, `
			UPDATE training_sessions SET detail_disposition=?, updated_at=?
			WHERE id=? AND household_id=? AND owner_user_id=?`, disposition, now, sessionID, p.HouseholdID, p.UserID)
		return err
	} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO training_raw_payloads (id, household_id, owner_user_id, session_id, kind, schema_version, sha256, payload, created_at)
		VALUES (?, ?, ?, ?, 'detail', 1, ?, ?, ?)
		ON CONFLICT (session_id, kind) DO UPDATE SET sha256=excluded.sha256, payload=excluded.payload`,
		newID(), p.HouseholdID, p.UserID, sessionID, hash, string(raw), now); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE training_sessions SET kind=?, raw_detail_hash=?, detail_disposition=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=?`,
		dp.Kind, hash, disposition, now, sessionID, p.HouseholdID, p.UserID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM training_sets WHERE session_id=?`, sessionID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM training_exercises WHERE session_id=?`, sessionID); err != nil {
		return err
	}

	var exercises []map[string]json.RawMessage
	_ = json.Unmarshal(dp.Detail, &exercises)
	for pos, ex := range exercises {
		exID := newID()
		name := rawString(ex, "actionLibraryName", "name", "title")
		muscle := rawString(ex, "mainMuscleGroupName", "muscle")
		group := rawString(ex, "actionLibraryId", "groupId", "id")
		exerciseFields, _ := json.Marshal(allowFields(ex, "forceControlScore", "amplitudeStableScore", "bilateralBalanceScore", "completionRate", "actionRating", "maxWeight", "leftWeights", "rightWeights", "weights", "level", "dataStatType", "completionMethod", "setsAndReps", "breakTime", "breakTime2", "leftBreakTimes", "rightBreakTimes", "counterweight2", "distance", "totalCapacity", "isBestAction"))
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO training_exercises (id, household_id, owner_user_id, session_id, position, external_group_id, name, muscle, provider_fields)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			exID, p.HouseholdID, p.UserID, sessionID, pos, group, name, muscle, string(exerciseFields)); err != nil {
			return err
		}
		sets := extractSets(ex)
		for setPos, set := range sets {
			rawSet, _ := json.Marshal(set)
			setFields, _ := json.Marshal(allowFields(set, "targetCount", "finishedCount", "weight", "level", "time", "breakTime", "maxHeartRate", "distance", "pace", "spm", "leftRight", "forceControlScore", "amplitudeStableScore", "bilateralBalanceScore", "actionRating", "capacity", "targetDistance", "finishedDistance"))
			weightReported := providerScalarText(set["weight"])
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO training_sets
					(id, household_id, owner_user_id, session_id, exercise_id, position, target_reps, reps, weight, weight_reported, weight_unit, seconds, completion_method, rest_secs, provider_fields, raw_payload)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
				newID(), p.HouseholdID, p.UserID, sessionID, exID, setPos,
				firstInt(set, "targetCount", "targetReps"), firstInt(set, "finishedCount", "reps"), floatOrNull(set["weight"]),
				weightReported, firstInt(set, "time", "seconds"), firstInt(set, "completionMethod", "selectCompletionMethod"),
				firstInt(ex, "breakTime", "breakTime2"), string(setFields), string(rawSet)); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

func allowFields(m map[string]json.RawMessage, keys ...string) map[string]json.RawMessage {
	out := make(map[string]json.RawMessage)
	for _, key := range keys {
		if value, ok := m[key]; ok {
			out[key] = append(json.RawMessage(nil), value...)
		}
	}
	return out
}

func firstInt(m map[string]json.RawMessage, keys ...string) any {
	for _, key := range keys {
		if v := intOrNull(m[key]); v != nil {
			return v
		}
	}
	return nil
}

func rawString(m map[string]json.RawMessage, keys ...string) string {
	for _, k := range keys {
		var s string
		if v, ok := m[k]; ok && json.Unmarshal(v, &s) == nil && s != "" {
			return s
		}
		var n json.Number
		if v, ok := m[k]; ok && json.Unmarshal(v, &n) == nil && n != "" {
			return n.String()
		}
	}
	return ""
}

func intOrNull(v json.RawMessage) any {
	var n json.Number
	if len(v) == 0 || json.Unmarshal(v, &n) != nil || n == "" {
		return nil
	}
	if i, err := n.Int64(); err == nil {
		return i
	}
	if f, err := n.Float64(); err == nil {
		return int64(f)
	}
	return nil
}

func floatOrNull(v json.RawMessage) any {
	var n json.Number
	if len(v) == 0 || json.Unmarshal(v, &n) != nil || n == "" {
		return nil
	}
	f, err := n.Float64()
	if err != nil {
		return nil
	}
	return f
}

func providerScalarText(v json.RawMessage) any {
	if len(v) == 0 || string(v) == "null" {
		return nil
	}
	var n json.Number
	if json.Unmarshal(v, &n) == nil && n != "" {
		return n.String()
	}
	var text string
	if json.Unmarshal(v, &text) == nil {
		return text
	}
	return nil
}

func extractSets(ex map[string]json.RawMessage) []map[string]json.RawMessage {
	var reps []map[string]json.RawMessage
	if raw, ok := ex["finishedReps"]; ok && json.Unmarshal(raw, &reps) == nil && len(reps) > 0 {
		return reps
	}
	var setsAndReps, weights, levels string
	_ = json.Unmarshal(ex["setsAndReps"], &setsAndReps)
	_ = json.Unmarshal(ex["weights"], &weights)
	_ = json.Unmarshal(ex["level"], &levels)
	targets := splitCSV(setsAndReps)
	loads := splitCSV(weights)
	lvls := splitCSV(levels)
	n := len(targets)
	if len(loads) > n {
		n = len(loads)
	}
	out := make([]map[string]json.RawMessage, 0, n)
	for i := 0; i < n; i++ {
		set := map[string]json.RawMessage{}
		if i < len(targets) {
			set["targetCount"] = json.RawMessage(targets[i])
		}
		if i < len(loads) {
			set["weight"] = json.RawMessage(loads[i])
		}
		if i < len(lvls) {
			set["level"] = json.RawMessage(lvls[i])
		}
		out = append(out, set)
	}
	return out
}

func splitCSV(s string) []string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	parts := strings.Split(s, ",")
	for i := range parts {
		parts[i] = strings.TrimSpace(parts[i])
	}
	return parts
}

// ListSessions returns the owner's workout summaries ordered by local date desc.
func (s *Service) ListSessions(ctx context.Context, p Principal, limit int) ([]Session, error) {
	if limit < 1 || limit > 200 {
		limit = 50
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, external_id, session_type, kind, title, workout_type, start_ts, end_ts, duration_secs, calories, volume, local_date, detail_disposition
		FROM training_sessions WHERE household_id=? AND owner_user_id=?
		ORDER BY start_ts DESC, id DESC LIMIT ?`,
		p.HouseholdID, p.UserID, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := []Session{}
	for rows.Next() {
		var sess Session
		var date sql.NullString
		if err := rows.Scan(&sess.ID, &sess.ExternalID, &sess.SessionType, &sess.Kind, &sess.Title, &sess.WorkoutType,
			&sess.StartTS, &sess.EndTS, &sess.DurationSecs, &sess.Calories, &sess.Volume, &date, &sess.DetailState); err != nil {
			return nil, err
		}
		if date.Valid {
			d := date.String
			sess.LocalDate = &d
		}
		if sess.StartTS > 0 {
			t := time.Unix(sess.StartTS, 0).UTC()
			sess.StartTime = &t
		}
		if sess.EndTS > 0 {
			t := time.Unix(sess.EndTS, 0).UTC()
			sess.EndTime = &t
		}
		out = append(out, sess)
	}
	return out, rows.Err()
}

func (s *Service) AggregateUTCPeriod(ctx context.Context, p Principal, from, toExclusive int64) (map[string]any, error) {
	if from <= 0 || toExclusive <= from {
		return nil, fmt.Errorf("%w: invalid date range", ErrValidation)
	}
	var sessions int
	var duration, calories int64
	err := s.DB.QueryRowContext(ctx, `
		SELECT COUNT(*),COALESCE(SUM(duration_secs),0),COALESCE(SUM(calories),0)
		FROM training_sessions WHERE household_id=? AND owner_user_id=? AND start_ts>=? AND start_ts<?`,
		p.HouseholdID, p.UserID, from, toExclusive).Scan(&sessions, &duration, &calories)
	if err != nil {
		return nil, err
	}
	return map[string]any{"sessions": sessions, "duration_secs": duration, "calories": calories, "basis": "provider-reported", "time_basis": "UTC"}, nil
}

// GetSession returns one owner-scoped session with its verbatim raw payloads,
// normalized exercises and user annotations.
func (s *Service) GetSession(ctx context.Context, p Principal, id string) (Session, error) {
	var sess Session
	var date sql.NullString
	err := s.DB.QueryRowContext(ctx, `
		SELECT id, external_id, session_type, kind, title, workout_type, start_ts, end_ts, duration_secs, calories, volume, local_date, detail_disposition
		FROM training_sessions WHERE id=? AND household_id=? AND owner_user_id=?`,
		id, p.HouseholdID, p.UserID).
		Scan(&sess.ID, &sess.ExternalID, &sess.SessionType, &sess.Kind, &sess.Title, &sess.WorkoutType,
			&sess.StartTS, &sess.EndTS, &sess.DurationSecs, &sess.Calories, &sess.Volume, &date, &sess.DetailState)
	if errors.Is(err, sql.ErrNoRows) {
		return Session{}, ErrNotFound
	}
	if err != nil {
		return Session{}, err
	}
	if date.Valid {
		d := date.String
		sess.LocalDate = &d
	}
	if sess.StartTS > 0 {
		t := time.Unix(sess.StartTS, 0).UTC()
		sess.StartTime = &t
	}
	if sess.EndTS > 0 {
		t := time.Unix(sess.EndTS, 0).UTC()
		sess.EndTime = &t
	}
	exRows, err := s.DB.QueryContext(ctx, `
		SELECT id, position, external_group_id, name, muscle, provider_fields FROM training_exercises
		WHERE session_id=? AND household_id=? AND owner_user_id=? ORDER BY position`,
		id, p.HouseholdID, p.UserID)
	if err != nil {
		return Session{}, err
	}
	sess.Exercises = []Exercise{}
	for exRows.Next() {
		var ex Exercise
		var providerFields string
		if exRows.Scan(&ex.ID, &ex.Position, &ex.ExternalGroupID, &ex.Name, &ex.Muscle, &providerFields) != nil {
			continue
		}
		_ = json.Unmarshal([]byte(providerFields), &ex.ProviderReported)
		ex.Sets = []Set{}
		sess.Exercises = append(sess.Exercises, ex)
	}
	_ = exRows.Close()
	for i := range sess.Exercises {
		setRows, err := s.DB.QueryContext(ctx, `
			SELECT position, target_reps, reps, weight, weight_reported, weight_unit, seconds, completion_method, rest_secs, provider_fields
			FROM training_sets WHERE exercise_id=? AND household_id=? AND owner_user_id=? ORDER BY position`,
			sess.Exercises[i].ID, p.HouseholdID, p.UserID)
		if err != nil {
			continue
		}
		for setRows.Next() {
			var st Set
			var target, reps, secs, cm, rest sql.NullInt64
			var weight sql.NullFloat64
			var weightRaw, weightUnit sql.NullString
			var providerFields string
			if setRows.Scan(&st.Position, &target, &reps, &weight, &weightRaw, &weightUnit, &secs, &cm, &rest, &providerFields) == nil {
				st.WeightUnitStatus = "unknown"
				if target.Valid {
					v := int(target.Int64)
					st.TargetReps = &v
				}
				if reps.Valid {
					v := int(reps.Int64)
					st.Reps = &v
				}
				if weight.Valid {
					v := weight.Float64
					st.Weight = &v
				}
				if weightRaw.Valid {
					v := weightRaw.String
					st.WeightReported = &v
				}
				if weightUnit.Valid {
					v := weightUnit.String
					st.WeightUnit = &v
				}
				if secs.Valid {
					v := int(secs.Int64)
					st.Seconds = &v
				}
				if cm.Valid {
					v := int(cm.Int64)
					st.CompletionMethod = &v
				}
				if rest.Valid {
					v := int(rest.Int64)
					st.RestSecs = &v
				}
				_ = json.Unmarshal([]byte(providerFields), &st.ProviderReported)
				sess.Exercises[i].Sets = append(sess.Exercises[i].Sets, st)
			}
		}
		_ = setRows.Close()
	}
	annRows, err := s.DB.QueryContext(ctx, `
		SELECT id, body, created_at FROM training_annotations
		WHERE session_id=? AND household_id=? AND owner_user_id=? ORDER BY created_at`,
		id, p.HouseholdID, p.UserID)
	if err == nil {
		sess.Annotations = []Annotation{}
		for annRows.Next() {
			var a Annotation
			var created string
			if annRows.Scan(&a.ID, &a.Body, &created) == nil {
				a.CreatedAt, _ = time.Parse(time.RFC3339Nano, created)
				sess.Annotations = append(sess.Annotations, a)
			}
		}
		_ = annRows.Close()
	}
	return sess, nil
}

// AnnotateSession adds a user-owned note without modifying reported fields.
func (s *Service) AnnotateSession(ctx context.Context, p Principal, sessionID, body string) (Annotation, error) {
	body = strings.TrimSpace(body)
	if body == "" || len(body) > 2000 {
		return Annotation{}, fmt.Errorf("%w: annotation body required (max 2000 chars)", ErrValidation)
	}
	var exists int
	if err := s.DB.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM training_sessions WHERE id=? AND household_id=? AND owner_user_id=?`,
		sessionID, p.HouseholdID, p.UserID).Scan(&exists); err != nil || exists == 0 {
		return Annotation{}, ErrNotFound
	}
	a := Annotation{ID: newID(), Body: body, CreatedAt: s.now()}
	_, err := s.DB.ExecContext(ctx, `
		INSERT INTO training_annotations (id, household_id, owner_user_id, session_id, body, created_at)
		VALUES (?, ?, ?, ?, ?, ?)`,
		a.ID, p.HouseholdID, p.UserID, sessionID, a.Body, fmtTime(a.CreatedAt))
	if err == nil {
		err = s.audit(ctx, p.UserID, p.HouseholdID, "training.session.annotate")
	}
	return a, err
}

func validatePlan(p *Plan) error {
	if p == nil || strings.TrimSpace(p.Name) == "" || len(p.Name) > 200 || len(p.Exercises) == 0 || len(p.Exercises) > 100 {
		return fmt.Errorf("%w: plan name and at least one exercise required", ErrValidation)
	}
	for _, ex := range p.Exercises {
		id, err := strconv.ParseInt(strings.TrimSpace(ex.ID), 10, 64)
		if err != nil || id <= 0 || strings.TrimSpace(ex.Title) == "" || len(ex.Title) > 200 || len(ex.Sets) == 0 || len(ex.Sets) > 100 || len(ex.Objective) > 500 {
			return fmt.Errorf("%w: each exercise needs an id and at least one set", ErrValidation)
		}
		for _, set := range ex.Sets {
			if set.Weight < 0 || math.IsNaN(set.Weight) || math.IsInf(set.Weight, 0) || set.Reps < 0 {
				return fmt.Errorf("%w: invalid set values", ErrValidation)
			}
			if set.Seconds != nil && *set.Seconds <= 0 {
				return fmt.Errorf("%w: timed set duration must be positive", ErrValidation)
			}
			if set.Mode != nil && (*set.Mode < 1 || *set.Mode > 5) {
				return fmt.Errorf("%w: invalid training mode", ErrValidation)
			}
			if set.Rest != nil && (*set.Rest < 0 || *set.Rest > 86400) {
				return fmt.Errorf("%w: invalid rest duration", ErrValidation)
			}
		}
	}
	return nil
}

func marshalPlan(p *Plan) (string, error) {
	b, err := json.Marshal(struct {
		Name      string         `json:"name"`
		Exercises []PlanExercise `json:"exercises"`
	}{p.Name, p.Exercises})
	return string(b), err
}

func scanPlan(sc interface{ Scan(...any) error }) (Plan, error) {
	var p Plan
	var planJSON, source, created, updated, publishState string
	var pubRev sql.NullInt64
	var pubCode sql.NullString
	var pubAt sql.NullString
	err := sc.Scan(&p.ID, &p.Name, &planJSON, &p.Revision, &source, &pubRev, &pubCode, &pubAt, &created, &updated, &publishState)
	if err != nil {
		return Plan{}, err
	}
	var body struct {
		Exercises []PlanExercise `json:"exercises"`
	}
	if err := json.Unmarshal([]byte(planJSON), &body); err != nil {
		return Plan{}, err
	}
	p.Exercises = body.Exercises
	p.Source = source
	p.PublishState = publishState
	if pubRev.Valid {
		v := int(pubRev.Int64)
		p.PublishedRevision = &v
	}
	if pubCode.Valid {
		v := pubCode.String
		p.PublishedTemplateCode = &v
	}
	if pubAt.Valid {
		t := parseTime(pubAt.String)
		p.PublishedAt = t
	}
	p.CreatedAt, _ = time.Parse(time.RFC3339Nano, created)
	p.UpdatedAt, _ = time.Parse(time.RFC3339Nano, updated)
	return p, nil
}

const planCols = `id, name, plan_json, revision, source, published_revision, published_template_code, published_at, created_at, updated_at,
	COALESCE(
		(SELECT state FROM training_publish_attempts a WHERE a.plan_id=training_plans.id AND a.household_id=training_plans.household_id AND a.owner_user_id=training_plans.owner_user_id AND a.state IN ('publishing','unknown') ORDER BY a.revision DESC LIMIT 1),
		(SELECT state FROM training_publish_attempts a WHERE a.plan_id=training_plans.id AND a.household_id=training_plans.household_id AND a.owner_user_id=training_plans.owner_user_id AND a.revision=training_plans.revision),
		'')`

func (s *Service) ListPlans(ctx context.Context, p Principal) ([]Plan, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT `+planCols+` FROM training_plans
		WHERE household_id=? AND owner_user_id=? AND deleted_at IS NULL ORDER BY updated_at DESC`,
		p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := []Plan{}
	for rows.Next() {
		pl, err := scanPlan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, pl)
	}
	return out, rows.Err()
}

func (s *Service) GetPlan(ctx context.Context, p Principal, id string) (Plan, error) {
	pl, err := scanPlan(s.DB.QueryRowContext(ctx, `
		SELECT `+planCols+` FROM training_plans
		WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL`, id, p.HouseholdID, p.UserID))
	if errors.Is(err, sql.ErrNoRows) {
		return Plan{}, ErrNotFound
	}
	return pl, err
}

func (s *Service) ListPlanVersions(ctx context.Context, p Principal, id string) ([]PlanVersion, error) {
	if _, err := s.GetPlan(ctx, p, id); err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT revision,name,plan_json,source,created_at FROM training_plan_versions
		WHERE plan_id=? AND household_id=? AND owner_user_id=? ORDER BY revision DESC`, id, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := []PlanVersion{}
	for rows.Next() {
		var version PlanVersion
		var body, created string
		if err := rows.Scan(&version.Revision, &version.Name, &body, &version.Source, &created); err != nil {
			return nil, err
		}
		var payload struct {
			Exercises []PlanExercise `json:"exercises"`
		}
		if err := json.Unmarshal([]byte(body), &payload); err != nil {
			return nil, err
		}
		version.Exercises = payload.Exercises
		version.CreatedAt, _ = time.Parse(time.RFC3339Nano, created)
		out = append(out, version)
	}
	return out, rows.Err()
}

func (s *Service) CreatePlan(ctx context.Context, p Principal, pl Plan) (Plan, error) {
	s.planMu.Lock()
	defer s.planMu.Unlock()
	if err := validatePlan(&pl); err != nil {
		return Plan{}, err
	}
	if pl.Source == "" {
		pl.Source = "user"
	}
	if pl.Source != "user" && pl.Source != "ai" {
		return Plan{}, fmt.Errorf("%w: invalid plan source", ErrValidation)
	}
	body, err := marshalPlan(&pl)
	if err != nil {
		return Plan{}, err
	}
	c, err := s.activeConnection(ctx, p)
	if err != nil {
		return Plan{}, err
	}
	now := fmtTime(s.now())
	pl.ID = newID()
	pl.Revision = 1
	var conn any
	if c != nil {
		conn = c.ID
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Plan{}, err
	}
	defer func() { _ = tx.Rollback() }()
	_, err = tx.ExecContext(ctx, `
		INSERT INTO training_plans
			(id, household_id, owner_user_id, connection_id, name, plan_json, source, revision, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
		pl.ID, p.HouseholdID, p.UserID, conn, pl.Name, body, pl.Source, now, now)
	if err != nil {
		return Plan{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO training_plan_versions (id,household_id,owner_user_id,plan_id,revision,name,plan_json,source,created_by,created_at)
		VALUES (?,?,?,?,1,?,?,?,?,?)`, newID(), p.HouseholdID, p.UserID, pl.ID, pl.Name, body, pl.Source, p.UserID, now); err != nil {
		return Plan{}, err
	}
	if err := auditWith(ctx, tx, p.UserID, p.HouseholdID, "training.plan.create", s.now()); err != nil {
		return Plan{}, err
	}
	if err := tx.Commit(); err != nil {
		return Plan{}, err
	}
	pl.CreatedAt, _ = time.Parse(time.RFC3339Nano, now)
	pl.UpdatedAt = pl.CreatedAt
	return pl, nil
}

func (s *Service) UpdatePlan(ctx context.Context, p Principal, id string, pl Plan, expectedRevision int) (Plan, error) {
	s.planMu.Lock()
	defer s.planMu.Unlock()
	if expectedRevision < 1 {
		return Plan{}, fmt.Errorf("%w: plan revision required", ErrValidation)
	}
	if err := validatePlan(&pl); err != nil {
		return Plan{}, err
	}
	body, err := marshalPlan(&pl)
	if err != nil {
		return Plan{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Plan{}, err
	}
	defer func() { _ = tx.Rollback() }()
	var current int
	var source string
	err = tx.QueryRowContext(ctx, `
		SELECT revision,source FROM training_plans WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL`,
		id, p.HouseholdID, p.UserID).Scan(&current, &source)
	if errors.Is(err, sql.ErrNoRows) {
		return Plan{}, ErrNotFound
	}
	if err != nil {
		return Plan{}, err
	}
	if expectedRevision > 0 && current != expectedRevision {
		return Plan{}, fmt.Errorf("%w: stale plan revision", ErrConflict)
	}
	now := fmtTime(s.now())
	if _, err := tx.ExecContext(ctx, `
		UPDATE training_plans SET name=?, plan_json=?, revision=revision+1, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL`,
		pl.Name, body, now, id, p.HouseholdID, p.UserID); err != nil {
		return Plan{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO training_plan_versions (id,household_id,owner_user_id,plan_id,revision,name,plan_json,source,created_by,created_at)
		VALUES (?,?,?,?,?,?,?,?,?,?)`, newID(), p.HouseholdID, p.UserID, id, current+1, pl.Name, body, source, p.UserID, now); err != nil {
		return Plan{}, err
	}
	if err := auditWith(ctx, tx, p.UserID, p.HouseholdID, "training.plan.update", s.now()); err != nil {
		return Plan{}, err
	}
	if err := tx.Commit(); err != nil {
		return Plan{}, err
	}
	return s.GetPlan(ctx, p, id)
}

func (s *Service) DeletePlan(ctx context.Context, p Principal, id string, expectedRevision int) error {
	s.planMu.Lock()
	defer s.planMu.Unlock()
	if expectedRevision < 1 {
		return fmt.Errorf("%w: plan revision required", ErrValidation)
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var current int
	if err := tx.QueryRowContext(ctx, `SELECT revision FROM training_plans WHERE id=? AND household_id=? AND owner_user_id=? AND deleted_at IS NULL`, id, p.HouseholdID, p.UserID).Scan(&current); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if current != expectedRevision {
		return fmt.Errorf("%w: stale plan revision", ErrConflict)
	}
	var unresolved int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM training_publish_attempts WHERE plan_id=? AND household_id=? AND owner_user_id=? AND state IN ('publishing','unknown')`, id, p.HouseholdID, p.UserID).Scan(&unresolved); err != nil {
		return err
	}
	if unresolved > 0 {
		return ErrPublishUnknown
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE training_plans SET deleted_at=?,revision=revision+1,updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND revision=? AND deleted_at IS NULL`,
		fmtTime(s.now()), fmtTime(s.now()), id, p.HouseholdID, p.UserID, expectedRevision)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	if err := auditWith(ctx, tx, p.UserID, p.HouseholdID, "training.plan.delete", s.now()); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Service) SetPreference(ctx context.Context, p Principal, kind, subject, value string) (Preference, error) {
	if kind != "avoid_exercise" && kind != "equipment" && kind != "note" {
		return Preference{}, fmt.Errorf("%w: invalid preference kind", ErrValidation)
	}
	subject = strings.TrimSpace(subject)
	value = strings.TrimSpace(value)
	if subject == "" || len(subject) > 200 || len(value) > 1000 {
		return Preference{}, fmt.Errorf("%w: subject and value required", ErrValidation)
	}
	id := newID()
	now := s.now()
	var storedID, createdAt string
	err := s.DB.QueryRowContext(ctx, `
		INSERT INTO training_preferences (id, household_id, owner_user_id, kind, subject, value, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (household_id, owner_user_id, kind, subject) DO UPDATE SET value=excluded.value
		RETURNING id,created_at`, id, p.HouseholdID, p.UserID, kind, subject, value, fmtTime(now)).Scan(&storedID, &createdAt)
	if err != nil {
		return Preference{}, err
	}
	if err := s.audit(ctx, p.UserID, p.HouseholdID, "training.preference.set"); err != nil {
		return Preference{}, err
	}
	created, _ := time.Parse(time.RFC3339Nano, createdAt)
	return Preference{ID: storedID, Kind: kind, Subject: subject, Value: value, CreatedAt: created}, nil
}

func (s *Service) ListPreferences(ctx context.Context, p Principal) ([]Preference, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, kind, subject, value, created_at FROM training_preferences
		WHERE household_id=? AND owner_user_id=? ORDER BY kind, subject`,
		p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := []Preference{}
	for rows.Next() {
		var pref Preference
		var created string
		if rows.Scan(&pref.ID, &pref.Kind, &pref.Subject, &pref.Value, &created) == nil {
			pref.CreatedAt, _ = time.Parse(time.RFC3339Nano, created)
			out = append(out, pref)
		}
	}
	return out, rows.Err()
}

func (s *Service) runPublisher(ctx context.Context, p Principal, planID, date string, dryRun bool) ([]byte, error) {
	c, err := s.activeConnection(ctx, p)
	if err != nil {
		return nil, err
	}
	if c == nil {
		return nil, ErrNotConnected
	}
	tok, err := s.currentToken(ctx, p, c)
	if err != nil {
		return nil, err
	}
	pl, err := s.GetPlan(ctx, p, planID)
	if err != nil {
		return nil, err
	}
	req, err := json.Marshal(map[string]any{
		"region":  c.Region,
		"dry_run": dryRun,
		"date":    date,
		"plan": map[string]any{
			"name":      pl.Name,
			"exercises": pl.Exercises,
		},
	})
	if err != nil {
		return nil, err
	}
	controlled, err := os.MkdirTemp("", "speediance-env-*")
	if err != nil {
		return nil, err
	}
	defer func() { _ = os.RemoveAll(controlled) }()
	tokenPath := filepath.Join(controlled, "token.json")
	if err := (&TokenStore{}).putAt(tokenPath, tok); err != nil {
		return nil, err
	}
	env := strictEnv(tokenPath, c.Region, strconv.Itoa(c.DeviceType), controlled)
	res, err := s.run(ctx, s.Binaries.Publish, nil, env, req, timeoutExtended)
	if err != nil {
		return nil, err
	}
	codeErr := classifyExit(res.Code)
	if errors.Is(codeErr, ErrAuthExpired) {
		// An explicit authentication rejection (exit 2 / code 91) means the
		// provider rejected the request before processing it. Refresh once
		// with saved credentials and retry the same request; any other failure
		// (including an uncertain transport result) is never retried.
		if refreshed, ok := s.tryReauth(ctx, p, c); ok {
			tok = refreshed
			if err := (&TokenStore{}).putAt(tokenPath, tok); err != nil {
				return nil, err
			}
			res, err = s.run(ctx, s.Binaries.Publish, nil, env, req, timeoutExtended)
			if err != nil {
				return nil, err
			}
			codeErr = classifyExit(res.Code)
		}
		if errors.Is(codeErr, ErrAuthExpired) {
			_ = s.setSyncState(ctx, c.ID, p, "auth_expired", "auth")
		}
	}
	if codeErr != nil {
		if res.Code == 3 {
			return res.Stdout, ErrReservationFailed
		}
		return nil, codeErr
	}
	return res.Stdout, nil
}

// PublishPreview returns the exact provider payload without any remote write.
func (s *Service) PublishPreview(ctx context.Context, p Principal, planID, date string) (PublishPreview, error) {
	unlock := s.lockOwner(p.HouseholdID, p.UserID)
	defer unlock()
	s.planMu.Lock()
	defer s.planMu.Unlock()
	out, err := s.runPublisher(ctx, p, planID, date, true)
	if err != nil {
		return PublishPreview{}, err
	}
	var parsed struct {
		Payload json.RawMessage `json:"payload"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil || len(parsed.Payload) == 0 {
		return PublishPreview{}, fmt.Errorf("%w: malformed preview response", ErrAPI)
	}
	pl, err := s.GetPlan(ctx, p, planID)
	if err != nil {
		return PublishPreview{}, err
	}
	return PublishPreview{Payload: parsed.Payload, PlanID: pl.ID, Revision: pl.Revision, Date: date}, nil
}

// Publish performs an authorized remote creation of a future workout template.
// Completed workout history is never modified. A failed reservation preserves
// the Recuerdos plan and returns the created template code.
func derefString(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func (s *Service) Publish(ctx context.Context, p Principal, planID, date string, expectedRevision int, authorized bool) (PublishResult, error) {
	if !authorized {
		return PublishResult{}, ErrPublishRequired
	}
	unlock := s.lockOwner(p.HouseholdID, p.UserID)
	defer unlock()
	s.planMu.Lock()
	defer s.planMu.Unlock()
	plBefore, err := s.GetPlan(ctx, p, planID)
	if err != nil {
		return PublishResult{}, err
	}
	if expectedRevision < 1 || expectedRevision != plBefore.Revision {
		return PublishResult{}, fmt.Errorf("%w: plan changed since preview", ErrConflict)
	}
	requestHashBytes, err := json.Marshal(struct {
		PlanID   string `json:"plan_id"`
		Revision int    `json:"revision"`
		Date     string `json:"date"`
	}{planID, expectedRevision, date})
	if err != nil {
		return PublishResult{}, err
	}
	requestHash := sha256Hex(requestHashBytes)
	var unresolved int
	if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM training_publish_attempts WHERE plan_id=? AND household_id=? AND owner_user_id=? AND state IN ('publishing','unknown')`, planID, p.HouseholdID, p.UserID).Scan(&unresolved); err != nil {
		return PublishResult{}, err
	}
	if unresolved > 0 {
		return PublishResult{}, ErrPublishUnknown
	}
	var attemptState, previousCode, previousHash string
	var previousDate sql.NullString
	err = s.DB.QueryRowContext(ctx, `
		SELECT state,COALESCE(template_code,''),scheduled_date,request_hash FROM training_publish_attempts
		WHERE plan_id=? AND household_id=? AND owner_user_id=? AND revision=?`,
		planID, p.HouseholdID, p.UserID, expectedRevision).Scan(&attemptState, &previousCode, &previousDate, &previousHash)
	if err == nil {
		switch attemptState {
		case "published":
			if previousHash != requestHash {
				return PublishResult{}, fmt.Errorf("%w: this plan revision was already published with different scheduling details", ErrConflict)
			}
			var d *string
			if previousDate.Valid {
				v := previousDate.String
				d = &v
			}
			return PublishResult{TemplateCode: previousCode, ScheduledDate: d, Revision: expectedRevision}, nil
		case "failed":
			// Authentication failure (code 91) means the last request was
			// rejected before processing. A user-triggered retry after reconnect
			// may reuse this revision; no unattended retry occurs.
		case "publishing", "unknown":
			return PublishResult{}, ErrPublishUnknown
		default:
			return PublishResult{}, ErrConflict
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return PublishResult{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return PublishResult{}, err
	}
	defer func() { _ = tx.Rollback() }()
	if attemptState == "failed" {
		if _, err := tx.ExecContext(ctx, `UPDATE training_publish_attempts SET state='publishing',request_hash=?,error_class=NULL,updated_at=? WHERE plan_id=? AND household_id=? AND owner_user_id=? AND revision=? AND state='failed'`,
			requestHash, fmtTime(s.now()), planID, p.HouseholdID, p.UserID, expectedRevision); err != nil {
			return PublishResult{}, err
		}
	} else {
		if _, err := tx.ExecContext(ctx, `INSERT INTO training_publish_attempts (id,household_id,owner_user_id,plan_id,revision,request_hash,state,created_at,updated_at) VALUES (?,?,?,?,?,?,'publishing',?,?)`,
			newID(), p.HouseholdID, p.UserID, planID, expectedRevision, requestHash, fmtTime(s.now()), fmtTime(s.now())); err != nil {
			return PublishResult{}, err
		}
	}
	if err := auditWith(ctx, tx, p.UserID, p.HouseholdID, "training.plan.publish_requested", s.now()); err != nil {
		return PublishResult{}, err
	}
	if err := tx.Commit(); err != nil {
		return PublishResult{}, err
	}

	out, err := s.runPublisher(ctx, p, planID, date, false)
	reservationFailed := errors.Is(err, ErrReservationFailed)
	var created struct {
		TemplateCode  string  `json:"template_code"`
		ScheduledDate *string `json:"scheduled_date"`
	}
	_ = json.Unmarshal(out, &created)
	if err != nil && !reservationFailed {
		state, class := "unknown", "api"
		if errors.Is(err, ErrAuthExpired) {
			state, class = "failed", "auth"
		}
		_, _ = s.DB.ExecContext(ctx, `UPDATE training_publish_attempts SET state=?,error_class=?,updated_at=? WHERE plan_id=? AND household_id=? AND owner_user_id=? AND revision=?`,
			state, class, fmtTime(s.now()), planID, p.HouseholdID, p.UserID, expectedRevision)
		if state == "unknown" {
			return PublishResult{}, ErrPublishUnknown
		}
		return PublishResult{}, err
	}
	if created.TemplateCode == "" {
		_, _ = s.DB.ExecContext(ctx, `UPDATE training_publish_attempts SET state='unknown',error_class='api',updated_at=? WHERE plan_id=? AND household_id=? AND owner_user_id=? AND revision=?`,
			fmtTime(s.now()), planID, p.HouseholdID, p.UserID, expectedRevision)
		return PublishResult{}, ErrPublishUnknown
	}
	now := fmtTime(s.now())
	tx, err = s.DB.BeginTx(ctx, nil)
	if err != nil {
		return PublishResult{}, err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx, `
		UPDATE training_plans SET published_revision=?, published_template_code=?, published_at=?, updated_at=?
		WHERE id=? AND household_id=? AND owner_user_id=? AND revision=? AND deleted_at IS NULL`,
		plBefore.Revision, created.TemplateCode, now, now, plBefore.ID, p.HouseholdID, p.UserID, expectedRevision)
	if err != nil {
		return PublishResult{}, err
	}
	updated, _ := res.RowsAffected()
	if updated != 1 {
		return PublishResult{}, ErrConflict
	}
	if _, err := tx.ExecContext(ctx, `UPDATE training_publish_attempts SET state='published',template_code=?,scheduled_date=?,updated_at=? WHERE plan_id=? AND household_id=? AND owner_user_id=? AND revision=?`,
		created.TemplateCode, nullStr(derefString(created.ScheduledDate)), now, planID, p.HouseholdID, p.UserID, expectedRevision); err != nil {
		return PublishResult{}, err
	}
	if err := auditWith(ctx, tx, p.UserID, p.HouseholdID, "training.plan.publish", s.now()); err != nil {
		return PublishResult{}, err
	}
	if err := tx.Commit(); err != nil {
		return PublishResult{}, err
	}
	result := PublishResult{
		TemplateCode: created.TemplateCode, ScheduledDate: created.ScheduledDate, Revision: plBefore.Revision,
	}
	if reservationFailed {
		return result, fmt.Errorf("%w: template %s was created; Recuerdos version remains available", ErrReservationFailed, created.TemplateCode)
	}
	return result, nil
}
