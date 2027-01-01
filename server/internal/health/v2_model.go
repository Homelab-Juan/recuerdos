package health

// ADR 0035 — Health events v2 (HealthKit activity, sleep, workouts and
// body mass). Additive contract on a new route: the frozen v1
// weigh-in contract (model.go/decode.go/validate.go) is untouched.
//
// This file carries the v2 wire DTOs, the additive v2 metric registry
// and the vocabulary constants. Everything specific to v2 validation,
// decoding, fingerprinting, storage and HTTP lives in the v2_* files.

import (
	"encoding/json"
	"time"
)

// EventsOperation is the v2 idempotency scope: exactly
// (resolved owner, health.event.create, eventId) — mirroring the v1
// scope shape (ADR 0014 D4) without touching it.
const EventsOperation = "health.event.create"

// ContractVersionV2 is the only contract version this route accepts.
// Missing/wrongly-typed versions fail at decode (400); a present but
// non-"2.0" version fails at the contract gate (422
// unsupported_contract_version), mirroring the v1 precedence shape.
const ContractVersionV2 = "2.0"

// Canonical event kinds (ADR 0035 §2; nutrition admission via the
// ADR 0035 addendum, 2027-01-01).
const (
	EventKindBodyMass       = "body_mass_observation"
	EventKindActivitySample = "activity_sample"
	EventKindActivityDaily  = "activity_daily_aggregate"
	EventKindSleepSession   = "sleep_session"
	EventKindWorkout        = "workout"
	EventKindNutritionDaily = "nutrition_daily_aggregate"
)

// v2 value classes: `direct` reuses the v1 ClassDirect token;
// provider_aggregate is new and additive.
const ClassProviderAggregate = "provider_aggregate"

// v2 source provenance (ADR 0035 §2): the closed source stamps every
// v2 event must carry.
const (
	OriginHealthKit     = "healthkit"
	AcquiredNativeIOSV2 = "native_ios_app"
	DecoderHealthKitIOS = "healthkit_ios"
)

// Workout activity types (ADR 0035 §2 closed token set).
var v2ActivityTypes = []string{
	"running", "walking", "cycling", "swimming", "strength_training", "hiit",
	"yoga", "hiking", "rowing", "elliptical", "other",
}

// Sleep stage tokens (ADR 0035 §2 closed set).
var v2SleepStages = []string{
	"in_bed", "asleep_unspecified", "asleep_core", "asleep_deep", "asleep_rem", "awake",
}

// --- v2 metric registry (ADR 0035 §2, additive) ----------------------

// MetricDefV2 is one immutable v2 registry entry. Scale is the minor
// unit multiplier and is always a power of ten: 1 => integer metric
// (zero fractional digits), 1000 => three fractional digits. Unit is
// the canonical unit string the client must deliver.
type MetricDefV2 struct {
	ID    string
	Unit  string
	Scale int64
}

var registryV2List = []MetricDefV2{
	{ID: "weight", Unit: "kg", Scale: 1000},
	{ID: "steps", Unit: "{count}", Scale: 1},
	{ID: "active_energy", Unit: "kcal", Scale: 1000},
	{ID: "distance", Unit: "km", Scale: 1000},
	{ID: "workout_duration", Unit: "s", Scale: 1},
	// Reserved for aggregate reads (ADR 0035 §2); never writable on
	// any v2 event kind in this slice.
	{ID: "sleep_asleep_duration", Unit: "s", Scale: 1},
	{ID: "sleep_in_bed_duration", Unit: "s", Scale: 1},
	// Nutrition daily aggregates (ADR 0035 addendum, 2027-01-01).
	// dietary_energy is food energy consumed (HealthKit
	// dietaryEnergyConsumed), normalized to kcal client-side.
	{ID: "dietary_energy", Unit: "kcal", Scale: 1000},
	{ID: "dietary_carbohydrates", Unit: "g", Scale: 1000},
	{ID: "dietary_fat_total", Unit: "g", Scale: 1000},
	{ID: "dietary_protein", Unit: "g", Scale: 1000},
}

var registryV2 = func() map[string]MetricDefV2 {
	m := make(map[string]MetricDefV2, len(registryV2List))
	for _, d := range registryV2List {
		m[d.ID] = d
	}
	return m
}()

// lookupMetricV2 returns the v2 registry entry for a metric id.
func lookupMetricV2(id string) (MetricDefV2, bool) {
	d, ok := registryV2[id]
	return d, ok
}

// fracDigitsV2 is the number of fractional decimal digits a metric
// with this scale can carry (scale 1 => 0, scale 1000 => 3). Values
// with more fractional digits than the scale reject (422): the scaled
// integer is exact, never rounded.
func fracDigitsV2(scale int64) int {
	digits := int64(0)
	for scale%10 == 0 && scale > 0 {
		scale /= 10
		digits++
	}
	return int(digits)
}

// Per-kind allowed metric sets and field gating (ADR 0035 §2; nutrition
// set via the ADR 0035 addendum).
var (
	v2BodyMassMetrics  = []string{"weight"}
	v2ActivityMetrics  = []string{"steps", "active_energy", "distance"}
	v2WorkoutMetrics   = []string{"active_energy", "distance", "workout_duration"}
	v2NutritionMetrics = []string{
		"dietary_energy", "dietary_carbohydrates", "dietary_fat_total", "dietary_protein",
	}
)

func v2MetricAllowed(kind, metricID string) bool {
	var set []string
	switch kind {
	case EventKindBodyMass:
		set = v2BodyMassMetrics
	case EventKindActivitySample, EventKindActivityDaily:
		set = v2ActivityMetrics
	case EventKindWorkout:
		set = v2WorkoutMetrics
	case EventKindNutritionDaily:
		set = v2NutritionMetrics
	default:
		return false
	}
	for _, id := range set {
		if id == metricID {
			return true
		}
	}
	return false
}

func v2KindAllowed(kind string) bool {
	switch kind {
	case EventKindBodyMass, EventKindActivitySample, EventKindActivityDaily,
		EventKindSleepSession, EventKindWorkout, EventKindNutritionDaily:
		return true
	}
	return false
}

// v2ValueClass maps a kind to its comparability bucket (ADR 0035 §2).
// Nutrition daily totals are client-derived day sums, like activity
// daily aggregates: provider_aggregate, never merged with direct values.
func v2ValueClass(kind string) string {
	switch kind {
	case EventKindActivityDaily, EventKindWorkout, EventKindNutritionDaily:
		return ClassProviderAggregate
	default:
		return ClassDirect
	}
}

// --- v2 caps (implementation constants, ADR 0014 D4 style) ------------

const (
	v2MaxStages           = 256
	v2MaxExtensions       = 16
	v2MaxExtKeyLen        = 64
	v2MaxExtValueLen      = 256
	v2MaxWeightKg         = 1000
	v2ListDefaultLimit    = 50
	v2ListMaxLimit        = 200
	v2MaxNutritionMetrics = 4
)

// --- v2 wire DTOs ------------------------------------------------------

// EventCreateRequest is the strictly decoded v2 ingestion DTO. Pointer
// fields make absent ≡ null explicit (the v1 canonicalization rule
// carried over). Decimal values are JSON strings; the raw token is kept
// so a float can be rejected as malformed (400) instead of being
// silently coerced.
type EventCreateRequest struct {
	ContractVersion *string            `json:"contractVersion"`
	EventID         *string            `json:"eventId"`
	Kind            *string            `json:"kind"`
	Timezone        *string            `json:"timezone"`
	OffsetSeconds   *int64             `json:"offsetSeconds"`
	ClientCreatedAt *string            `json:"clientCreatedAt"`
	Source          *EventSourceInput  `json:"source"`
	MeasuredAtUtc   *string            `json:"measuredAtUtc"`
	StartUtc        *string            `json:"startUtc"`
	EndUtc          *string            `json:"endUtc"`
	LocalDate       *string            `json:"localDate"`
	ActivityType    *string            `json:"activityType"`
	Metrics         []EventMetricInput `json:"metrics"`
	Stages          []EventStageInput  `json:"stages"`
	Extensions      map[string]string  `json:"extensions"`
}

// EventSourceInput is the required v2 provenance object. The three
// required stamps are closed strings; sourceBundleId/deviceName are
// optional bounded comparability labels (never credentials).
type EventSourceInput struct {
	OriginSystem   *string `json:"originSystem"`
	AcquiredVia    *string `json:"acquiredVia"`
	DecoderID      *string `json:"decoderId"`
	SourceBundleID *string `json:"sourceBundleId"`
	DeviceName     *string `json:"deviceName"`
}

// EventMetricInput is one v2 metric entry. ValueRaw keeps the verbatim
// token so non-string (float) values reject at decode; ValueText is the
// decoded string view populated by DecodeEventRequest.
type EventMetricInput struct {
	MetricID       *string         `json:"metricId"`
	PresenceStatus *string         `json:"presenceStatus"`
	ValueRaw       json.RawMessage `json:"value"`
	Unit           *string         `json:"unit"`

	// Decoded view populated by DecodeEventRequest (not a wire field;
	// json:"-" so case-variant wire keys can never target it).
	ValueText *string `json:"-"`
}

// EventStageInput is one sleep stage span.
type EventStageInput struct {
	Stage    *string `json:"stage"`
	StartUtc *string `json:"startUtc"`
	EndUtc   *string `json:"endUtc"`
}

// NormalizedV2Event is the validated, storage-shaped v2 event. Accepted
// rows are immutable: corrections are new events (ADR 0035 §1).
type NormalizedV2Event struct {
	EventID         string
	ContractVersion string
	Kind            string
	ValueClass      string
	OriginSystem    string
	AcquiredVia     string
	DecoderID       string
	Timezone        string
	OffsetSeconds   int64
	MeasuredAtUTC   *time.Time
	StartUTC        *time.Time
	EndUTC          *time.Time
	LocalDate       *string
	ActivityType    *string
	Extensions      map[string]string
	Values          []NormalizedV2Value
	Stages          []NormalizedV2Stage
}

// NormalizedV2Value is one validated metric row. ValueText keeps the
// delivered decimal string verbatim (round-trip exact); ValueScaled is
// the exact integer minor-unit value (never rounded: values with more
// fractional digits than the scale reject).
type NormalizedV2Value struct {
	MetricID       string
	PresenceStatus string
	ValueText      *string
	ValueScaled    *int64
	Unit           *string
	Scale          *int64
}

// NormalizedV2Stage is one validated sleep stage span.
type NormalizedV2Stage struct {
	Stage    string
	StartUTC time.Time
	EndUTC   time.Time
}
