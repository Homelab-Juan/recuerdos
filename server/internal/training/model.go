// Package training owns the provider-neutral Recuerdos training domain and the
// Speediance account/cloud integration (ADR 0012).
package training

import (
	"encoding/json"
	"errors"
	"time"
)

var (
	ErrValidation        = errors.New("validation failed")
	ErrUnauthenticated   = errors.New("authentication required")
	ErrAuthExpired       = errors.New("speediance authentication expired: reconnect required")
	ErrAPI               = errors.New("upstream API failure")
	ErrNotFound          = errors.New("not found")
	ErrConflict          = errors.New("conflict")
	ErrNotConnected      = errors.New("no active Speediance connection")
	ErrSyncBusy          = errors.New("training sync already running or recently completed")
	ErrProvisionLimited  = errors.New("Speediance provisioning is rate limited")
	ErrPublishRequired   = errors.New("explicit publish authorization required")
	ErrReservationFailed = errors.New("template created but calendar reservation failed")
	ErrPublishUnknown    = errors.New("publish outcome is uncertain; do not retry")
	ErrCredentialStorage = errors.New("encrypted credential storage is unavailable")
)

// Principal is the owner-scoped identity resolved from a Recuerdos session.
type Principal struct {
	UserID      string
	HouseholdID string
}

// Connection is the owner's persisted Speediance account link.
type Connection struct {
	ID                  string     `json:"-"`
	Region              string     `json:"region"`
	DeviceType          int        `json:"device_type"`
	ExternalUserID      string     `json:"-"`
	State               string     `json:"state"`
	SyncState           string     `json:"sync_state"`
	RememberCredentials bool       `json:"remember_credentials"`
	LastSyncAt          *time.Time `json:"last_sync_at"`
	LastErrorClass      string     `json:"last_error_class"`
	CreatedAt           time.Time  `json:"created_at"`
}

// Status is the owner-visible connection and synchronization state.
type Status struct {
	Connected      bool        `json:"connected"`
	Connection     *Connection `json:"connection"`
	LastSyncAt     *time.Time  `json:"last_sync_at"`
	SyncState      string      `json:"sync_state"`
	RequiresAction string      `json:"requires_action,omitempty"`
	// CredentialsSaved reports that this owner's connection has readable
	// encrypted credentials on the server (never the secret itself).
	CredentialsSaved bool `json:"credentials_saved"`
	// CredentialStorage reports whether the server has a master key
	// configured and can accept "remember" connections.
	CredentialStorage bool `json:"credential_storage"`
	SessionCount      int  `json:"session_count"`
	CoveredWindows    int  `json:"covered_windows"`
	PlanCount         int  `json:"plan_count"`
	LastFetched       int  `json:"last_fetched"`
	LastImported      int  `json:"last_imported"`
	LastUpdated       int  `json:"last_updated"`
	LastFailed        int  `json:"last_failed"`
	LastSkipped       int  `json:"last_skipped"`
}

// SyncResult reports one synchronization run.
type SyncResult struct {
	Imported    int       `json:"imported"`
	Updated     int       `json:"updated"`
	Replayed    int       `json:"replayed"`
	Details     int       `json:"details"`
	Skipped     int       `json:"skipped"`
	CoveredFrom string    `json:"covered_from"`
	CoveredTo   string    `json:"covered_to"`
	LastSyncAt  time.Time `json:"last_sync_at"`
	Status      string    `json:"status"`
}

type CoveredWindow struct {
	From string `json:"from"`
	To   string `json:"to"`
}

// Exercise is one normalized occurrence inside a workout session.
type Exercise struct {
	ID               string                     `json:"id"`
	Position         int                        `json:"position"`
	ExternalGroupID  string                     `json:"external_group_id"`
	Name             string                     `json:"name"`
	Muscle           string                     `json:"muscle"`
	ProviderReported map[string]json.RawMessage `json:"provider_reported,omitempty"`
	Sets             []Set                      `json:"sets"`
}

// LibraryExercise is a cloud catalogue entry returned for the mapped account's device type.
type LibraryExercise struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Muscle string `json:"muscle"`
	Tab    string `json:"tab"`
}

// Set is one normalized set, with the verbatim provider set payload retained.
type Set struct {
	Position         int                        `json:"position"`
	TargetReps       *int                       `json:"target_reps"`
	Reps             *int                       `json:"reps"`
	Weight           *float64                   `json:"weight"`
	WeightReported   *string                    `json:"weight_reported"`
	WeightUnit       *string                    `json:"weight_unit"`
	WeightUnitStatus string                     `json:"weight_unit_status"`
	Seconds          *int                       `json:"seconds"`
	CompletionMethod *int                       `json:"completion_method"`
	RestSecs         *int                       `json:"rest_secs"`
	ProviderReported map[string]json.RawMessage `json:"provider_reported,omitempty"`
	Raw              json.RawMessage            `json:"-"`
}

// Session is an immutable provider-reported workout with normalized exercises.
type Session struct {
	ID           string       `json:"id"`
	ExternalID   string       `json:"external_id"`
	SessionType  int          `json:"session_type"`
	Kind         string       `json:"kind"`
	Title        string       `json:"title"`
	WorkoutType  string       `json:"workout_type"`
	StartTS      int64        `json:"start_ts"`
	EndTS        int64        `json:"end_ts"`
	StartTime    *time.Time   `json:"start_time"`
	EndTime      *time.Time   `json:"end_time"`
	DurationSecs int64        `json:"duration_secs"`
	Calories     int64        `json:"calories"`
	Volume       string       `json:"volume"`
	LocalDate    *string      `json:"local_date"`
	DetailState  string       `json:"detail_state"`
	Exercises    []Exercise   `json:"exercises"`
	Annotations  []Annotation `json:"annotations"`
}

// Annotation is a user-owned note attached to an immutable session.
type Annotation struct {
	ID        string    `json:"id"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"created_at"`
}

// Plan is a Recuerdos-authored future workout plan in the CLI's frozen plan shape.
type Plan struct {
	ID                    string         `json:"id"`
	Name                  string         `json:"name"`
	Exercises             []PlanExercise `json:"exercises"`
	Source                string         `json:"source"`
	Revision              int            `json:"revision"`
	PublishedRevision     *int           `json:"published_revision"`
	PublishedTemplateCode *string        `json:"published_template_code"`
	PublishedAt           *time.Time     `json:"published_at"`
	PublishState          string         `json:"publish_state"`
	CreatedAt             time.Time      `json:"created_at"`
	UpdatedAt             time.Time      `json:"updated_at"`
}

type PlanVersion struct {
	Revision  int            `json:"revision"`
	Name      string         `json:"name"`
	Exercises []PlanExercise `json:"exercises"`
	Source    string         `json:"source"`
	CreatedAt time.Time      `json:"created_at"`
}

// PlanExercise and PlanSet mirror speediance-cli/internal/template's frozen plan input.
type PlanExercise struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	Objective string    `json:"objective,omitempty"`
	Sets      []PlanSet `json:"sets"`
}

type PlanSet struct {
	Reps    int     `json:"reps"`
	Weight  float64 `json:"weight"`
	Mode    *int    `json:"mode"`
	Rest    *int    `json:"rest"`
	Seconds *int    `json:"seconds,omitempty"`
}

// Preference is structured, persistent training context for the agent.
type Preference struct {
	ID        string    `json:"id"`
	Kind      string    `json:"kind"`
	Subject   string    `json:"subject"`
	Value     string    `json:"value"`
	CreatedAt time.Time `json:"created_at"`
}

// PublishPreview is the exact payload that would be sent to Speediance.
type PublishPreview struct {
	Payload  json.RawMessage `json:"payload"`
	PlanID   string          `json:"plan_id"`
	Revision int             `json:"revision"`
	Date     string          `json:"date,omitempty"`
}

// PublishResult records a remote publication.
type PublishResult struct {
	TemplateCode  string  `json:"template_code"`
	ScheduledDate *string `json:"scheduled_date"`
	Revision      int     `json:"revision"`
}

// CurrentFeed is the owner-facing "current" view: a live, bounded digest of
// the Speediance account plus the templates this account reserved on the
// machine calendar. The cloud exposes no calendar-list endpoint, so the
// reserved list is exactly what Recuerdos published with a date (ADR 0021);
// programs scheduled inside the Speediance app itself stay invisible here.
type CurrentFeed struct {
	AsOf     time.Time        `json:"as_of"`
	Days     int              `json:"days"`
	Sessions []CurrentSession `json:"sessions"`
	Reserved []CurrentReserve `json:"reserved"`
}

// CurrentSession is one recent completed session — the CLI's digest row
// (`workouts --json`), re-emitted in the same shape so the PWA reads what
// the capability binary already models.
type CurrentSession struct {
	TrainingID   int64       `json:"training_id"`
	Title        string      `json:"title"`
	Date         *string     `json:"date"`
	DurationSecs int64       `json:"duration_secs"`
	Calories     int64       `json:"calories"`
	Volume       json.Number `json:"volume"`
	Type         string      `json:"type"`
	Kind         string      `json:"kind"`
}

// CurrentReserve is one template reserved on the machine calendar for a day.
type CurrentReserve struct {
	PlanID        string `json:"plan_id"`
	PlanName      string `json:"plan_name"`
	TemplateCode  string `json:"template_code"`
	ScheduledDate string `json:"scheduled_date"`
	State         string `json:"state"`
	Revision      int    `json:"revision"`
}
