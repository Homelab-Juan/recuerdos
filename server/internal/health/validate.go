package health

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // IANA validation/derivation must not depend on host zoneinfo
)

// Normalized event: the server-derived validation output a later
// persistence milestone stores atomically. The server never
// recalculates body-composition estimates — NormalizedValue.Scaled
// is only the representation-layer rescaling of the delivered
// decimal string (D1.3); originals are retained verbatim.
type NormalizedValue struct {
	Kind                string
	Presence            string
	OriginalText        *string // verbatim; nil unless reported
	Unit                *string // canonical UCUM string; nil for indexes/non-reported
	Scaled              *int64  // nil unless reported
	CalculationLocation string
	CalculatorID        string
	DecoderID           string
}

type NormalizedSnapshot struct {
	Disposition             string // server-assigned: complete_for_source | missing
	AgeYears                *int64
	SexCategory             *string
	SexEncoding             *string
	HeightText              *string
	HeightUnit              *string
	HeightNormalizedMM      *int64 // canonical metres×1000; nil unless unit == cm (D2.5)
	ProfileConfigStatus     *string
	UnitPreferencesReported *string
	ActivityLevelReported   *string
	AthleteModeReported     *string
}

type NormalizedEvent struct {
	EventID               string
	ContractVersion       string
	MeasuredUTC           *time.Time
	TimeBasis             string
	DerivationStatus      string
	TimestampDisagreement bool
	FutureAtIngest        bool
	EpochSuspect          bool
	DeviceClassReported   *string
	DeviceSlot            *string
	Values                []NormalizedValue // registry order, exactly 11
	Snapshot              NormalizedSnapshot
	Epoch                 string // "stamped" (new-contract) | "legacy"
}

const (
	EpochStamped = "stamped"
	EpochLegacy  = "legacy"
)

// CheckContractVersion is the contract gate (ADR 0014 D4): a present
// but malformed version or an unknown major fails closed with
// ErrUnsupportedContractVersion. Higher minors are tolerated only
// because strict decoding already confined additive content to
// `extensions` (unknown fields elsewhere are 400 at decode).
func CheckContractVersion(v string) error {
	parts := strings.Split(v, ".")
	if len(parts) != 2 {
		return fmt.Errorf("%w: malformed version", ErrUnsupportedContractVersion)
	}
	for _, p := range parts {
		if p == "" {
			return fmt.Errorf("%w: malformed version", ErrUnsupportedContractVersion)
		}
		for _, c := range p {
			if c < '0' || c > '9' {
				return fmt.Errorf("%w: malformed version", ErrUnsupportedContractVersion)
			}
		}
	}
	major, err := strconv.Atoi(parts[0])
	if err != nil {
		return fmt.Errorf("%w: malformed version", ErrUnsupportedContractVersion)
	}
	if major != 1 {
		return fmt.Errorf("%w: unknown major", ErrUnsupportedContractVersion)
	}
	return nil
}

// NormalizeAndValidate runs tiered validation (ADR 0014 D2) over a
// strictly decoded request: structural completeness (400-class),
// presence/value/unit consistency, provenance-epoch stamp
// combinations, snapshot rules, the audited presence matrix where
// evidenced, hard dimensional bounds, and timestamp derivation.
// App-derived clamps (parser save gate, calculator clamps) are
// provenance labels only and are never rejection bounds here.
func NormalizeAndValidate(req *MeasureEventRequest, now time.Time) (*NormalizedEvent, error) {
	byKind, err := indexValues(req)
	if err != nil {
		return nil, err
	}
	epoch, err := detectEpoch(req.Values)
	if err != nil {
		return nil, err
	}
	out := &NormalizedEvent{
		EventID: Str(req.EventID), ContractVersion: Str(req.ContractVersion),
		DeviceClassReported: req.DeviceClassReported, DeviceSlot: req.DeviceSlot,
		Epoch: epoch,
	}
	for _, def := range Registry {
		nv, err := normalizeValue(def, byKind[def.Kind])
		if err != nil {
			return nil, err
		}
		out.Values = append(out.Values, nv)
	}
	if Str(byKind[KindWeight].PresenceStatus) != PresenceReported {
		return nil, validationf("weight must be reported on a weigh-in")
	}
	snap, err := validateSnapshot(req.ProfileSnapshot, epoch)
	if err != nil {
		return nil, err
	}
	out.Snapshot = snap
	if epoch == EpochStamped {
		if err := checkPresenceMatrix(req, byKind, snap); err != nil {
			return nil, err
		}
	}
	if err := validateTimes(req, out, now); err != nil {
		return nil, err
	}
	return out, nil
}

func indexValues(req *MeasureEventRequest) (map[string]*MetricValueInput, error) {
	if len(req.Values) != len(Registry) {
		return nil, fmt.Errorf("%w: values must contain exactly one entry per registry metric", ErrMalformed)
	}
	byKind := make(map[string]*MetricValueInput, len(Registry))
	for i := range req.Values {
		v := &req.Values[i]
		kind := Str(v.Kind)
		if kind == "" {
			return nil, fmt.Errorf("%w: value kind is required", ErrMalformed)
		}
		if _, ok := LookupMetric(kind); !ok {
			return nil, fmt.Errorf("%w: unknown metric kind", ErrMalformed)
		}
		if _, dup := byKind[kind]; dup {
			return nil, fmt.Errorf("%w: duplicate metric kind", ErrMalformed)
		}
		if v.PresenceStatus == nil {
			return nil, fmt.Errorf("%w: presenceStatus is required", ErrMalformed)
		}
		byKind[kind] = v
	}
	for _, def := range Registry {
		if _, ok := byKind[def.Kind]; !ok {
			return nil, fmt.Errorf("%w: missing metric entry", ErrMalformed)
		}
	}
	return byKind, nil
}

type stampCombo struct{ loc, calc, dec string }

// detectEpoch classifies the event as stamped (new-contract) or
// legacy and validates every row's stamp combination. Mixing epochs
// rejects: a legacy calculator fact must never be guessed for a
// stamped row, nor a stamp fabricated for a legacy row (D1.4, R-4).
func detectEpoch(values []MetricValueInput) (string, error) {
	legacy := false
	for _, v := range values {
		if Str(v.DecoderID) == DecoderUnknownLegacy || Str(v.CalculationLocation) == CalcUnknownLegacy || Str(v.CalculatorID) == CalculatorUnknownLegacy {
			legacy = true
			break
		}
	}
	for _, v := range values {
		kind := Str(v.Kind)
		combo := stampCombo{Str(v.CalculationLocation), Str(v.CalculatorID), Str(v.DecoderID)}
		if combo.loc == "" || combo.calc == "" || combo.dec == "" {
			return "", validationf("per-value provenance stamps are required")
		}
		reported := Str(v.PresenceStatus) == PresenceReported
		if legacy {
			want := stampCombo{CalcUnknownLegacy, CalculatorUnknownLegacy, DecoderUnknownLegacy}
			if isDirectKind(kind) && reported {
				want = stampCombo{CalcNone, CalculatorNone, DecoderUnknownLegacy}
			}
			if combo != want {
				return "", validationf("legacy provenance combination mismatch")
			}
		} else {
			var want stampCombo
			switch {
			case reported && isDirectKind(kind):
				want = stampCombo{CalcNone, CalculatorNone, DecoderOkOkParserIOS}
			case reported:
				want = stampCombo{CalcNativeClient, CalculatorOkOkV2LibIOSPort, DecoderOkOkParserIOS}
			default: // R-4: no calculation ran for non-reported rows
				want = stampCombo{CalcNone, CalculatorNone, DecoderOkOkParserIOS}
			}
			if combo != want {
				return "", validationf("provenance combination mismatch")
			}
		}
	}
	if legacy {
		return EpochLegacy, nil
	}
	return EpochStamped, nil
}

func normalizeValue(def MetricDef, v *MetricValueInput) (NormalizedValue, error) {
	nv := NormalizedValue{
		Kind: def.Kind, Presence: Str(v.PresenceStatus),
		CalculationLocation: Str(v.CalculationLocation),
		CalculatorID:        Str(v.CalculatorID),
		DecoderID:           Str(v.DecoderID),
	}
	switch nv.Presence {
	case PresenceReported:
		// handled below
	case PresenceMissing, PresenceUnsupported, PresenceSentinelMissing:
		// handled below
	default:
		// not_applicable / unreadable are reserved vocabulary with
		// no v1 weigh-in case; anything else is unknown.
		return nv, validationf("presence status not valid for this payload")
	}
	if v.ValueNonString {
		return nv, validationf("decimal values must be strings")
	}
	if nv.Presence == PresenceReported {
		if v.ValueText == nil {
			return nv, validationf("reported value requires a decimal string")
		}
		if def.Unit == "" { // index kinds: canonical unit is NULL
			if v.Unit != nil {
				return nv, fmt.Errorf("%w: index kinds carry no unit", ErrUnsupportedUnit)
			}
		} else {
			if v.Unit == nil {
				return nv, validationf("reported value requires its canonical unit")
			}
			if *v.Unit != def.Unit {
				return nv, fmt.Errorf("%w: unit does not match metric", ErrUnsupportedUnit)
			}
			nv.Unit = v.Unit
		}
		p, err := parseDecimal(*v.ValueText, def.IntegerGrammar)
		if err != nil {
			return nv, validationf("decimal grammar violation")
		}
		if decimalIsNegative(p) {
			return nv, validationf("negative values are not valid")
		}
		if def.Percent && decimalExceeds100(p) {
			return nv, validationf("percent outside 0-100 scale domain")
		}
		scaled, err := p.scaled(def.Scale)
		if err != nil {
			return nv, validationf("scaled value overflow")
		}
		nv.OriginalText = v.ValueText
		nv.Scaled = &scaled
		return nv, nil
	}
	// Non-reported: explicit null value and null unit (absent ≡ null).
	if v.ValueText != nil {
		return nv, validationf("non-reported values carry no decimal text")
	}
	if v.Unit != nil {
		return nv, validationf("non-reported values carry no unit")
	}
	return nv, nil
}

func validateSnapshot(s *ProfileSnapshotInput, epoch string) (NormalizedSnapshot, error) {
	if epoch == EpochLegacy {
		// Legacy disposition is server-assigned `missing` with ALL
		// inputs NULL — never backfilled from today's profile (H-10).
		if s != nil && !snapshotAllNull(s) {
			return NormalizedSnapshot{}, validationf("legacy snapshot must carry no inputs")
		}
		return NormalizedSnapshot{Disposition: SnapshotMissing}, nil
	}
	if s == nil {
		return NormalizedSnapshot{}, validationf("new-contract events require a profile snapshot")
	}
	if s.HeightNonString {
		return NormalizedSnapshot{}, validationf("height must be a decimal string")
	}
	if s.AgeYears == nil || *s.AgeYears < 0 {
		return NormalizedSnapshot{}, validationf("ageYears is required and must be non-negative")
	}
	// Sex pair: both present or both null — and a complete new-device
	// snapshot requires the pair (R-3 tokens, no normalization).
	if (s.SexCategory == nil) != (s.SexEncoding == nil) {
		return NormalizedSnapshot{}, validationf("sex category and encoding must be supplied together")
	}
	if s.SexCategory == nil {
		return NormalizedSnapshot{}, validationf("sex pair is required on new-contract events")
	}
	if *s.SexCategory != SexMale && *s.SexCategory != SexFemale {
		return NormalizedSnapshot{}, validationf("sex category token not recognized")
	}
	if *s.SexEncoding != SexEncodingBoolMale {
		return NormalizedSnapshot{}, validationf("sex encoding token not recognized")
	}
	if s.HeightText == nil || s.HeightUnit == nil || *s.HeightUnit == "" {
		return NormalizedSnapshot{}, validationf("height value and unit are required")
	}
	hp, err := parseDecimal(*s.HeightText, false)
	if err != nil || decimalIsNegative(hp) {
		return NormalizedSnapshot{}, validationf("height decimal is invalid")
	}
	if s.ProfileConfigStatus == nil ||
		(*s.ProfileConfigStatus != ProfileUserConfigured && *s.ProfileConfigStatus != ProfileAppDefaultFabricated) {
		return NormalizedSnapshot{}, validationf("profileConfigStatus is required on new-contract events")
	}
	out := NormalizedSnapshot{
		Disposition:             SnapshotCompleteForSource,
		AgeYears:                s.AgeYears,
		SexCategory:             s.SexCategory,
		SexEncoding:             s.SexEncoding,
		HeightText:              s.HeightText,
		HeightUnit:              s.HeightUnit,
		ProfileConfigStatus:     s.ProfileConfigStatus,
		UnitPreferencesReported: s.UnitPreferencesReported,
		ActivityLevelReported:   s.ActivityLevelReported,
		AthleteModeReported:     s.AthleteModeReported,
	}
	if *s.HeightUnit == "cm" {
		mm, err := hp.scaled(heightScaleFromCM)
		if err != nil {
			return NormalizedSnapshot{}, validationf("height scaled overflow")
		}
		out.HeightNormalizedMM = &mm
	}
	// Unknown height units stay verbatim with normalized NULL (D2.5).
	return out, nil
}

func snapshotAllNull(s *ProfileSnapshotInput) bool {
	return s.AgeYears == nil && s.SexCategory == nil && s.SexEncoding == nil &&
		s.HeightText == nil && !s.HeightNonString && s.HeightUnit == nil &&
		s.ProfileConfigStatus == nil && s.UnitPreferencesReported == nil &&
		s.ActivityLevelReported == nil && s.AthleteModeReported == nil
}

// checkPresenceMatrix enforces the audited sentinel/presence matrix
// (D2.2, Accepted-evidenced) wherever the payload itself evidences
// the cell: variant, impedance value, and snapshot age are all
// client-delivered facts. Unevidenced cells are not reconstructed.
func checkPresenceMatrix(req *MeasureEventRequest, byKind map[string]*MetricValueInput, snap NormalizedSnapshot) error {
	variant := Str(req.DeviceClassReported)
	imp := byKind[KindImpedance]
	unsupportedVariant := variant == "OKOK V11" || variant == "OKOK VF0"

	if unsupportedVariant {
		if Str(imp.PresenceStatus) != PresenceUnsupported {
			return validationf("presence matrix mismatch")
		}
		for _, k := range compositionKinds {
			if *byKind[k].PresenceStatus != PresenceUnsupported {
				return validationf("presence matrix mismatch")
			}
		}
		return nil
	}
	if *imp.PresenceStatus == PresenceUnsupported {
		for _, k := range compositionKinds {
			if *byKind[k].PresenceStatus != PresenceUnsupported {
				return validationf("presence matrix mismatch")
			}
		}
		return nil
	}
	if *imp.PresenceStatus == PresenceSentinelMissing {
		// Evidenced cell: composition is all-or-nothing missing.
		for _, k := range compositionKinds {
			if *byKind[k].PresenceStatus != PresenceMissing {
				return validationf("presence matrix mismatch")
			}
		}
		return nil
	}
	if *imp.PresenceStatus != PresenceReported {
		return validationf("presence matrix mismatch")
	}
	// Impedance reported: zero is a sentinel only on V20/C0-evidenced
	// records; an unevidenced zero is a flagged reported value (H-7).
	p, err := parseDecimal(Str(imp.ValueText), false)
	if err != nil {
		return validationf("impedance decimal is invalid") // already validated; unreachable
	}
	if decimalIsZero(p) {
		if variant == "OKOK V20" || variant == "OKOK C0" {
			return validationf("presence matrix mismatch")
		}
		return nil // unevidenced zero: flagged reported, matrix not reconstructed
	}
	age := *snap.AgeYears
	want := map[string]string{}
	if age <= 5 {
		for _, k := range compositionKinds {
			want[k] = PresenceMissing
		}
	} else if age <= 17 {
		for _, k := range compositionKinds {
			want[k] = PresenceReported
		}
		want[KindWaterPercent] = PresenceSentinelMissing
		want[KindProteinPercent] = PresenceSentinelMissing
		want[KindVisceralFatIndex] = PresenceSentinelMissing
		want[KindMetabolicAge] = PresenceMissing
	} else {
		for _, k := range compositionKinds {
			want[k] = PresenceReported
		}
	}
	for k, w := range want {
		if *byKind[k].PresenceStatus != w {
			return validationf("presence matrix mismatch")
		}
	}
	return nil
}

// --- timestamps (ADR 0014 D2.4) --------------------------------------

// measuredLocal grammar is intentionally narrow in M10.5: the frozen
// semantics are "verbatim local date-time text, no zone/Z/offset",
// while the exact capture grammar pins with the future client
// (U-43). Accepted layouts here are the mock-client scope.
var localLayouts = []string{
	"2006-01-02T15:04:05.999999999",
	"2006-01-02T15:04:05",
	"2006-01-02 15:04:05.999999999",
	"2006-01-02 15:04:05",
}

var offsetSuffixRe = regexp.MustCompile(`[+-]\d{2}:\d{2}(:\d{2})?$`)

func parseLocalWall(s string) (time.Time, error) {
	if s == "" || strings.HasSuffix(s, "Z") || strings.Contains(s, "[") || offsetSuffixRe.MatchString(s) {
		return time.Time{}, fmt.Errorf("local text carries zone information")
	}
	for _, layout := range localLayouts {
		if t, err := time.Parse(layout, s); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("unrecognized local layout")
}

func loadIANA(name string) (*time.Location, error) {
	if name == "UTC" {
		return time.UTC, nil
	}
	if !strings.Contains(name, "/") {
		return nil, fmt.Errorf("timezone is not an IANA name")
	}
	loc, err := time.LoadLocation(name)
	if err != nil || loc == time.Local {
		return nil, fmt.Errorf("unknown timezone")
	}
	return loc, nil
}

// deriveFromLocal computes the UTC instant from wall-clock components
// held in a UTC-carrier time.Time, applying D2.4 rules: explicit
// offset wins over tz (flagged), DST gap/ambiguity yield NULL UTC
// with a recorded status — never a shifted guess.
func deriveFromLocal(wall time.Time, loc *time.Location, offset *int64) (*time.Time, string) {
	if offset != nil {
		utc := wall.Add(-time.Duration(*offset) * time.Second)
		if loc != nil {
			_, tzOff := utc.In(loc).Zone()
			if int64(tzOff) != *offset {
				return &utc, DerivationOffsetTZMismatch
			}
		}
		return &utc, DerivationDerived
	}
	if loc == nil {
		return nil, DerivationNone
	}
	cand := time.Date(wall.Year(), wall.Month(), wall.Day(),
		wall.Hour(), wall.Minute(), wall.Second(), wall.Nanosecond(), loc)
	if !sameWall(cand.In(loc), wall) {
		return nil, DerivationDSTGap
	}
	for _, d := range []time.Duration{-time.Hour, time.Hour} {
		if sameWall(cand.Add(d).In(loc), wall) {
			return nil, DerivationDSTAmbiguous
		}
	}
	utc := cand.UTC()
	return &utc, DerivationDerived
}

func sameWall(t, wall time.Time) bool {
	return t.Year() == wall.Year() && t.Month() == wall.Month() && t.Day() == wall.Day() &&
		t.Hour() == wall.Hour() && t.Minute() == wall.Minute() && t.Second() == wall.Second() &&
		t.Nanosecond() == wall.Nanosecond()
}

func validateTimes(req *MeasureEventRequest, out *NormalizedEvent, now time.Time) error {
	var instant *time.Time
	if req.MeasuredInstant != nil {
		s := *req.MeasuredInstant
		if !strings.HasSuffix(s, "Z") {
			return validationf("measuredInstant must be a UTC Z-form")
		}
		t, err := time.Parse(time.RFC3339Nano, s)
		if err != nil {
			return validationf("measuredInstant is not a valid timestamp")
		}
		if t.Year() < 1970 {
			return validationf("measuredInstant before epoch floor")
		}
		instant = &t
	}
	var loc *time.Location
	if req.MeasuredTimezone != nil {
		l, err := loadIANA(*req.MeasuredTimezone)
		if err != nil {
			return validationf("measuredTimezone is not an IANA name")
		}
		loc = l
	}
	if req.MeasuredOffsetSeconds != nil && (*req.MeasuredOffsetSeconds < -43200 || *req.MeasuredOffsetSeconds > 50400) {
		return validationf("measuredOffsetSeconds out of range")
	}
	var wall time.Time
	hasLocal := req.MeasuredLocal != nil
	if hasLocal {
		w, err := parseLocalWall(*req.MeasuredLocal)
		if err != nil {
			return validationf("measuredLocal is not valid local date-time text")
		}
		wall = w
	}
	if req.ClientCreatedAt != nil {
		if _, err := time.Parse(time.RFC3339Nano, *req.ClientCreatedAt); err != nil {
			return validationf("clientCreatedAt is not a valid timestamp")
		}
	}

	var derived *time.Time
	derivedStatus := DerivationNone
	if hasLocal {
		derived, derivedStatus = deriveFromLocal(wall, loc, req.MeasuredOffsetSeconds)
	}

	switch {
	case instant != nil:
		out.MeasuredUTC = instant
		out.TimeBasis = TimeBasisInstantReported
		out.DerivationStatus = DerivationNone
		if hasLocal {
			if derivedStatus == DerivationOffsetTZMismatch {
				out.DerivationStatus = DerivationOffsetTZMismatch
			}
			if derived != nil && !derived.Equal(*instant) {
				out.TimestampDisagreement = true
			}
		}
	case hasLocal && derived != nil:
		out.MeasuredUTC = derived
		out.TimeBasis = TimeBasisDerivedFromLocal
		out.DerivationStatus = derivedStatus
	case hasLocal && (derivedStatus == DerivationDSTGap || derivedStatus == DerivationDSTAmbiguous):
		// Failed DST derivation: stored NULL-UTC, flagged (D2.4).
		out.TimeBasis = TimeBasisDerivedFromLocal
		out.DerivationStatus = derivedStatus
	case hasLocal:
		return validationf("local time without timezone or offset is not a usable basis")
	default:
		return validationf("no usable time basis")
	}
	if out.MeasuredUTC != nil {
		out.FutureAtIngest = out.MeasuredUTC.After(now)
		out.EpochSuspect = out.MeasuredUTC.Equal(time.Unix(0, 0).UTC())
	}
	return nil
}
