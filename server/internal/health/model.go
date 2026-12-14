// Package health is the Health ingestion contract core and M10.6
// persistent backend (ADR 0013/0014, API_CONTRACT §3.6): typed DTOs,
// strict decoding, deterministic normalization/validation, the
// canonical fingerprint, the idempotency/attribution decision
// service, the atomic SQLite repository, device pairing/credential
// lifecycle, and owner-scoped reads.
//
// M10.6 mounting boundary: api.Server mounts the handler only with
// the production SQLite repository and the real device-credential
// resolver. The ingest route fails closed (generic 401) without a
// resolver; session routes register only with a real identity
// service. Legacy-history import remains deferred.
package health

import (
	"encoding/json"
	"errors"
	"fmt"
)

// Domain errors, mapped to the frozen HTTP taxonomy by the handler
// (API_CONTRACT §3.6). Internal messages may name fields but never
// carry payload values; HTTP responses use fixed generic messages.
var (
	ErrMalformed                  = errors.New("malformed request")
	ErrPayloadTooLarge            = errors.New("payload too large")
	ErrValidation                 = errors.New("validation failed")
	ErrUnsupportedContractVersion = errors.New("unsupported contract version")
	ErrUnsupportedUnit            = errors.New("unsupported unit")
	ErrIdempotencyReuse           = errors.New("idempotency key reused with a different payload")
	ErrIDConflict                 = errors.New("identifier already exists")
	ErrEventExists                = errors.New("event already exists") // repository race signal
	ErrNoBinding                  = errors.New("no active binding")
)

func validationf(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrValidation, fmt.Sprintf(format, args...))
}

// Explicit contract limits (ADR 0014 D4: numbers are implementation
// constants with boundary tests; body cap => 413, logical caps => 422).
const (
	MaxBodyBytes       = 64 * 1024 // 413 payload_too_large above this
	MaxExtensionsBytes = 8192      // raw extensions subtree cap (422 above)
	MaxExtensionsDepth = 8         // nested object/array depth in extensions (422)
	MaxExtensionsNodes = 128       // total nodes in extensions (422)
	MaxDecimalTextLen  = 64        // decimal-string values / height (422)
	MaxTextFieldLen    = 128       // timezone, device class, tokens (422)
	MaxBodyDepth       = 32        // JSON nesting anywhere in the body (400)
)

// Idempotency operation scope (ADR 0014 D4).
const Operation = "health.measurement_event.create"

// NormalizationVersion is the server-derived representation label for
// the v1 scales in D1.3. It joins the comparability bucket (D1.5) and
// is never client-supplied.
const NormalizationVersion = "v1"

// --- metric registry (ADR 0014 D1, Conditional-Proposed tables) ---

// Metric kinds: exactly eleven v1 canonical metrics.
const (
	KindWeight             = "weight"
	KindImpedance          = "impedance"
	KindBodyFatPercent     = "body_fat_percent"
	KindWaterPercent       = "water_percent"
	KindMusclePercent      = "muscle_percent"
	KindProteinPercent     = "protein_percent"
	KindBoneMass           = "bone_mass"
	KindLeanBodyMass       = "lean_body_mass"
	KindBasalMetabolicRate = "basal_metabolic_rate"
	KindVisceralFatIndex   = "visceral_fat_index"
	KindMetabolicAge       = "metabolic_age"
)

// Value classes.
const (
	ClassDirect             = "direct"
	ClassClientCalculated   = "client_calculated"
	ClassVendorFormulaIndex = "vendor_formula_index"
)

// MetricDef is one immutable v1 registry entry. Unit is the canonical
// UCUM 2.3 string, or "" (SQL NULL) for unitless indexes.
type MetricDef struct {
	Kind           string
	Class          string
	Unit           string
	Scale          int64
	IntegerGrammar bool // metabolic_age: strict integer text only
	Percent        bool // 0–100 scale-domain hard bound
}

// registry is the immutable v1 metric table (ADR 0014 D1.6:
// entries are immutable once used; admission is registry + ADR).
var registry = []MetricDef{
	{Kind: KindWeight, Class: ClassDirect, Unit: "kg", Scale: 1000},
	{Kind: KindImpedance, Class: ClassDirect, Unit: "Ohm", Scale: 10},
	{Kind: KindBodyFatPercent, Class: ClassClientCalculated, Unit: "%", Scale: 1000, Percent: true},
	{Kind: KindWaterPercent, Class: ClassClientCalculated, Unit: "%", Scale: 1000, Percent: true},
	{Kind: KindMusclePercent, Class: ClassClientCalculated, Unit: "%", Scale: 1000, Percent: true},
	{Kind: KindProteinPercent, Class: ClassClientCalculated, Unit: "%", Scale: 1000, Percent: true},
	{Kind: KindBoneMass, Class: ClassClientCalculated, Unit: "kg", Scale: 1000},
	{Kind: KindLeanBodyMass, Class: ClassClientCalculated, Unit: "kg", Scale: 1000},
	{Kind: KindBasalMetabolicRate, Class: ClassClientCalculated, Unit: "kcal", Scale: 1000},
	{Kind: KindVisceralFatIndex, Class: ClassVendorFormulaIndex, Unit: "", Scale: 1000},
	{Kind: KindMetabolicAge, Class: ClassVendorFormulaIndex, Unit: "", Scale: 1, IntegerGrammar: true},
}

var registryByKind = func() map[string]MetricDef {
	m := make(map[string]MetricDef, len(registry))
	for _, d := range registry {
		m[d.Kind] = d
	}
	return m
}()

// LookupMetric returns the registry entry for a canonical kind.
func LookupMetric(kind string) (MetricDef, bool) {
	d, ok := registryByKind[kind]
	return d, ok
}

// DirectKinds and composition kinds partition the registry by class.
func isDirectKind(kind string) bool {
	if d, ok := registryByKind[kind]; ok {
		return d.Class == ClassDirect
	}
	return false
}

var compositionKinds = []string{
	KindBodyFatPercent, KindWaterPercent, KindMusclePercent, KindProteinPercent,
	KindBoneMass, KindLeanBodyMass, KindBasalMetabolicRate,
	KindVisceralFatIndex, KindMetabolicAge,
}

// --- presence / provenance vocabularies (ADR 0014 D1.4/D2.2/D2.3) ---

const (
	PresenceReported        = "reported"
	PresenceMissing         = "missing"
	PresenceUnsupported     = "unsupported"
	PresenceNotApplicable   = "not_applicable"
	PresenceUnreadable      = "unreadable"
	PresenceSentinelMissing = "sentinel_missing"
)

const (
	CalcNone            = "none"
	CalcNativeClient    = "native_client"
	CalcRecuerdosServer = "recuerdos_server"
	CalcVendorCloud     = "vendor_cloud" // ADR 0016: OkOK cloud-reported composition
	CalcUnknownLegacy   = "unknown_legacy"

	CalculatorNone             = "none"
	CalculatorOkOkV2LibIOSPort = "okok_v2lib_ios_port"
	CalculatorOkokCloud        = "okok_cloud" // ADR 0016
	CalculatorUnknownLegacy    = "unknown_legacy"

	DecoderOkOkParserIOS = "okok_parser_ios"
	DecoderOkokCloudAPI  = "okok_cloud_api" // ADR 0016
	DecoderUnknownLegacy = "unknown_legacy"
)

// Provider provenance (ADR 0016): the OkOK cloud pull provider
// beside the openScale iOS push provider.
const (
	OriginOkokIOS         = "okok"
	OriginOkokCloud       = "okok_cloud"
	AcquiredOkokCloudAPI  = "okok_cloud_api"
	TimeBasisLocalUnzoned = "local_unzoned"
)

// Sex-token pair approved by the owner (R-3, ADR 0014 M10.5 addendum).
const (
	SexMale             = "male"
	SexFemale           = "female"
	SexEncodingBoolMale = "bool_isMale_v1"
)

// profile_config_status values.
const (
	ProfileUserConfigured       = "user_configured"
	ProfileAppDefaultFabricated = "app_default_fabricated"
	ProfileUnknownLegacy        = "unknown_legacy"
)

// Server-assigned snapshot dispositions (never client-supplied).
const (
	SnapshotCompleteForSource = "complete_for_source"
	SnapshotMissing           = "missing"
)

// Time bases / derivation statuses (ADR 0014 D2.4).
const (
	TimeBasisInstantReported   = "instant_reported"
	TimeBasisDerivedFromLocal  = "derived_from_local"
	DerivationNone             = "none_known"
	DerivationDerived          = "derived"
	DerivationDSTGap           = "dst_gap"
	DerivationDSTAmbiguous     = "dst_ambiguous"
	DerivationOffsetMismatch   = "offset_mismatch"
	DerivationOffsetTZMismatch = "offset_timezone_mismatch"
)

// height normalization: canonical metres ×1000 (== millimetres) from cm.
const heightScaleFromCM = 10 // cm ×10 = mm = metres×1000

// --- wire DTOs (API_CONTRACT §3.6 concepts; field spellings per the
// GV-1…GV-6 synthetic vectors, to be confirmed against the first real
// client payload) ---

// MeasureEventRequest is the strictly decoded ingestion DTO. Pointer
// fields make absent ≡ null explicit (the frozen canonicalization
// rule). Decimal values never appear as JSON numbers: they are raw
// tokens here and become strings only after a type check.
type MeasureEventRequest struct {
	ContractVersion       *string               `json:"contractVersion"`
	EventID               *string               `json:"eventId"`
	MeasuredInstant       *string               `json:"measuredInstant"`
	MeasuredLocal         *string               `json:"measuredLocal"`
	MeasuredTimezone      *string               `json:"measuredTimezone"`
	MeasuredOffsetSeconds *int64                `json:"measuredOffsetSeconds"`
	ClientCreatedAt       *string               `json:"clientCreatedAt"`
	DeviceSlot            *string               `json:"deviceSlot"`
	DeviceClassReported   *string               `json:"deviceClassReported"`
	ProfileSnapshot       *ProfileSnapshotInput `json:"profileSnapshot"`
	Values                []MetricValueInput    `json:"values"`
	Extensions            json.RawMessage       `json:"extensions"`
}

// ProfileSnapshotInput is the client-delivered frozen snapshot copy.
// snapshot_disposition is server-assigned and is never a wire field.
type ProfileSnapshotInput struct {
	AgeYears                *int64          `json:"ageYears"`
	SexCategory             *string         `json:"sexCategory"`
	SexEncoding             *string         `json:"sexEncoding"`
	HeightValueRaw          json.RawMessage `json:"heightValue"`
	HeightUnit              *string         `json:"heightUnit"`
	ProfileConfigStatus     *string         `json:"profileConfigStatus"`
	UnitPreferencesReported *string         `json:"unitPreferencesReported"`
	ActivityLevelReported   *string         `json:"activityLevelReported"`
	AthleteModeReported     *string         `json:"athleteModeReported"`

	// Decoded views populated by DecodeRequest (not wire fields;
	// json:"-" so case-variant wire keys can never target them).
	HeightText      *string `json:"-"`
	HeightNonString bool    `json:"-"`
}

// MetricValueInput is one presence-explicit registry-metric entry.
type MetricValueInput struct {
	Kind                *string         `json:"kind"`
	PresenceStatus      *string         `json:"presenceStatus"`
	ValueRaw            json.RawMessage `json:"value"`
	Unit                *string         `json:"unit"`
	CalculationLocation *string         `json:"calculationLocation"`
	CalculatorID        *string         `json:"calculatorId"`
	DecoderID           *string         `json:"decoderId"`

	// Decoded view populated by DecodeRequest (not a wire field;
	// json:"-" so case-variant wire keys can never target it).
	ValueText      *string `json:"-"`
	ValueNonString bool    `json:"-"`
}

// Str dereferences an optional string ("" when absent/null).
func Str(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func strPtr(p *string) any {
	if p == nil {
		return nil
	}
	return *p
}
