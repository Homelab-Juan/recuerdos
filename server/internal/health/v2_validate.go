package health

// ADR 0035 v2 tiered validation/normalization. Every rule here is
// 422-class (ErrValidation / ErrUnsupportedContractVersion); the
// 400/413-class structural rules live in the v2 decoder. The v1
// validator (validate.go) is untouched: v2 kinds, stamps and registry
// entries are additive.

import (
	"fmt"
	"math/big"
	"strings"
	"time"
)

// v2 timestamp storage/comparison format: fixed nine-digit fractional
// seconds. Valid RFC3339 and lexicographically ordered, so SQL text
// comparisons over stored timestamps are chronological (the list
// ordering and keyset cursors depend on it).
const v2TimeFormat = "2006-01-02T15:04:05.000000000Z"

// fmtTimeV2 renders a UTC instant in the fixed-width v2 form.
func fmtTimeV2(t time.Time) string { return t.UTC().Format(v2TimeFormat) }

// parseStrictUTCV2 parses a strict RFC3339 UTC timestamp: an uppercase
// `Z` designator and seconds are required; fractional seconds are
// allowed. Offset spellings ("+00:00") and lowercase `z` reject.
func parseStrictUTCV2(s string) (time.Time, error) {
	if len(s) < 20 || s[len(s)-1] != 'Z' {
		return time.Time{}, validationf("timestamp must be strict RFC3339 UTC")
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return time.Time{}, validationf("timestamp must be strict RFC3339 UTC")
	}
	return t.UTC(), nil
}

// parseClientCreatedAtV2 parses the clientCreatedAt hint: any valid
// RFC3339 instant (offsets allowed). It is excluded from the
// fingerprint and never stored; it only proves the field is well-formed.
func parseClientCreatedAtV2(s string) error {
	if len(s) == 0 || len(s) > 64 {
		return validationf("clientCreatedAt is required and must be RFC3339")
	}
	if _, err := time.Parse(time.RFC3339, s); err != nil {
		return validationf("clientCreatedAt must be RFC3339")
	}
	return nil
}

// parseLocalDateV2 validates a YYYY-MM-DD calendar date (strict shape
// plus calendar validity; Go's layout parser alone accepts short forms).
func parseLocalDateV2(s string) error {
	if len(s) != 10 || s[4] != '-' || s[7] != '-' {
		return validationf("localDate must be YYYY-MM-DD")
	}
	for _, i := range []int{0, 1, 2, 3, 5, 6, 8, 9} {
		if s[i] < '0' || s[i] > '9' {
			return validationf("localDate must be YYYY-MM-DD")
		}
	}
	if _, err := time.Parse("2006-01-02", s); err != nil {
		return validationf("localDate is not a valid calendar date")
	}
	return nil
}

// parseTimezoneV2 validates an IANA timezone name via time.LoadLocation
// (the package embeds time/tzdata, so this never depends on host
// zoneinfo). The empty name resolves to UTC in Go and must reject
// explicitly; "Local" is a host concept, not a client timezone.
func parseTimezoneV2(s string) error {
	if s == "" || len(s) > MaxTextFieldLen {
		return validationf("timezone is required")
	}
	if s == "Local" {
		return validationf("timezone is not a valid IANA zone")
	}
	if _, err := time.LoadLocation(s); err != nil {
		return validationf("timezone is not a valid IANA zone")
	}
	return nil
}

// parseDecimalV2 validates the v2 decimal grammar and computes the exact
// scaled integer. Grammar: [0-9]+(\.[0-9]{1,fracDigits})? — unsigned,
// no exponent; more fractional digits than the metric scale rejects
// (no rounding). Range guards: weight must be > 0 and <= 1000 kg; every
// metric's scaled integer must fit int64. All arithmetic is big-integer
// decimal-string arithmetic; binary floating point never touches a value.
func parseDecimalV2(text string, def MetricDefV2) (*string, *int64, error) {
	if text == "" || len(text) > MaxDecimalTextLen {
		return nil, nil, validationf("decimal value is required")
	}
	maxFrac := fracDigitsV2(def.Scale)
	intPart, fracPart := text, ""
	if i := strings.IndexByte(text, '.'); i >= 0 {
		if maxFrac == 0 {
			return nil, nil, validationf("decimal value does not allow fractional digits")
		}
		intPart, fracPart = text[:i], text[i+1:]
		if fracPart == "" || strings.Contains(fracPart, ".") {
			return nil, nil, validationf("invalid decimal grammar")
		}
		if len(fracPart) > maxFrac {
			return nil, nil, validationf("decimal value has more fractional digits than the metric scale")
		}
	}
	if intPart == "" {
		return nil, nil, validationf("invalid decimal grammar")
	}
	for i := 0; i < len(intPart); i++ {
		if intPart[i] < '0' || intPart[i] > '9' {
			return nil, nil, validationf("invalid decimal grammar")
		}
	}
	for i := 0; i < len(fracPart); i++ {
		if fracPart[i] < '0' || fracPart[i] > '9' {
			return nil, nil, validationf("invalid decimal grammar")
		}
	}
	digits, ok := new(big.Int).SetString(intPart+fracPart, 10)
	if !ok {
		return nil, nil, validationf("invalid decimal grammar")
	}
	// Exact scaling: scale is a power of ten >= 10^fracLen, so the
	// division is always exact; the remainder check is defense in depth.
	num := new(big.Int).Mul(digits, big.NewInt(def.Scale))
	den := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(len(fracPart))), nil)
	q, r := new(big.Int).QuoRem(num, den, new(big.Int))
	if r.Sign() != 0 {
		return nil, nil, validationf("scaled value is not exact")
	}
	if !q.IsInt64() {
		return nil, nil, validationf("scaled value overflow")
	}
	if def.ID == "weight" {
		// Own comparability bucket: strictly positive, sane upper bound.
		if digits.Sign() == 0 {
			return nil, nil, validationf("weight must be positive")
		}
		limit := new(big.Int).Mul(big.NewInt(v2MaxWeightKg),
			new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(len(fracPart))), nil))
		if digits.Cmp(limit) > 0 {
			return nil, nil, validationf("weight is out of range")
		}
	}
	scaled := q.Int64()
	return &text, &scaled, nil
}

func v2PresenceValid(s string) bool {
	switch s {
	case PresenceReported, PresenceMissing, PresenceUnsupported,
		PresenceNotApplicable, PresenceUnreadable, PresenceSentinelMissing:
		return true
	}
	return false
}

func v2StageValid(s string) bool {
	for _, st := range v2SleepStages {
		if st == s {
			return true
		}
	}
	return false
}

func v2ActivityTypeValid(s string) bool {
	for _, at := range v2ActivityTypes {
		if at == s {
			return true
		}
	}
	return false
}

// normalizeEventV2 runs the full v2 validation over a strictly decoded
// request and returns the storage-shaped event. Kind gating rejects
// kind-inappropriate fields; per-kind cardinality, span ordering and
// the metric registry rules are enforced exactly as ADR 0035 §2.
func normalizeEventV2(req *EventCreateRequest) (*NormalizedV2Event, error) {
	if Str(req.ContractVersion) != ContractVersionV2 {
		return nil, fmt.Errorf("%w: v2 route accepts only %s", ErrUnsupportedContractVersion, ContractVersionV2)
	}
	kind := Str(req.Kind)
	if !v2KindAllowed(kind) {
		return nil, validationf("kind is not a v2 event kind")
	}
	if err := parseTimezoneV2(Str(req.Timezone)); err != nil {
		return nil, err
	}
	if req.OffsetSeconds == nil || *req.OffsetSeconds < -50400 || *req.OffsetSeconds > 50400 {
		return nil, validationf("offsetSeconds is required and must be within [-50400, 50400]")
	}
	if err := parseClientCreatedAtV2(Str(req.ClientCreatedAt)); err != nil {
		return nil, err
	}
	if err := validateSourceV2(req.Source); err != nil {
		return nil, err
	}
	if err := validateExtensionsV2(req.Extensions); err != nil {
		return nil, err
	}

	out := &NormalizedV2Event{
		EventID:         Str(req.EventID),
		ContractVersion: ContractVersionV2,
		Kind:            kind,
		ValueClass:      v2ValueClass(kind),
		OriginSystem:    OriginHealthKit,
		AcquiredVia:     AcquiredNativeIOSV2,
		DecoderID:       DecoderHealthKitIOS,
		Timezone:        Str(req.Timezone),
		OffsetSeconds:   *req.OffsetSeconds,
	}
	if len(req.Extensions) > 0 {
		out.Extensions = req.Extensions
	}

	// Kind gating: reject fields that do not belong to this kind.
	// activityType belongs to workout only; stages to sleep_session only.
	switch kind {
	case EventKindBodyMass, EventKindActivitySample, EventKindActivityDaily, EventKindSleepSession, EventKindNutritionDaily:
		if req.ActivityType != nil {
			return nil, validationf("activityType is not valid for this kind")
		}
	}
	switch kind {
	case EventKindBodyMass, EventKindActivitySample, EventKindActivityDaily, EventKindWorkout, EventKindNutritionDaily:
		if req.Stages != nil {
			return nil, validationf("stages are not valid for this kind")
		}
	}
	switch kind {
	case EventKindBodyMass, EventKindActivitySample, EventKindSleepSession, EventKindWorkout:
		if req.LocalDate != nil {
			return nil, validationf("localDate is not valid for this kind")
		}
	}
	switch kind {
	case EventKindActivitySample, EventKindActivityDaily, EventKindSleepSession, EventKindWorkout, EventKindNutritionDaily:
		if req.MeasuredAtUtc != nil {
			return nil, validationf("measuredAtUtc is not valid for this kind")
		}
	}
	if kind == EventKindSleepSession && req.Metrics != nil {
		return nil, validationf("sleep_session carries no metrics array")
	}

	switch kind {
	case EventKindBodyMass:
		if req.MeasuredAtUtc == nil {
			return nil, validationf("measuredAtUtc is required")
		}
		t, err := parseStrictUTCV2(*req.MeasuredAtUtc)
		if err != nil {
			return nil, err
		}
		out.MeasuredAtUTC = &t
		if req.StartUtc != nil || req.EndUtc != nil {
			return nil, validationf("startUtc/endUtc are not valid for this kind")
		}
	case EventKindActivitySample, EventKindActivityDaily, EventKindSleepSession, EventKindWorkout, EventKindNutritionDaily:
		if req.StartUtc == nil || req.EndUtc == nil {
			return nil, validationf("startUtc and endUtc are required")
		}
		start, err := parseStrictUTCV2(*req.StartUtc)
		if err != nil {
			return nil, err
		}
		end, err := parseStrictUTCV2(*req.EndUtc)
		if err != nil {
			return nil, err
		}
		if end.Before(start) {
			return nil, validationf("endUtc must not be before startUtc")
		}
		out.StartUTC = &start
		out.EndUTC = &end
	}

	switch kind {
	case EventKindActivityDaily, EventKindNutritionDaily:
		if req.LocalDate == nil {
			return nil, validationf("localDate is required")
		}
		if err := parseLocalDateV2(*req.LocalDate); err != nil {
			return nil, err
		}
		d := *req.LocalDate
		out.LocalDate = &d
	case EventKindWorkout:
		if req.ActivityType == nil || !v2ActivityTypeValid(*req.ActivityType) {
			return nil, validationf("activityType is required and must be a closed-set token")
		}
		at := *req.ActivityType
		out.ActivityType = &at
	}

	// Metrics (sleep carries none; workout allows zero).
	if kind != EventKindSleepSession {
		minMetrics, maxMetrics := 0, 3
		switch kind {
		case EventKindBodyMass, EventKindActivitySample:
			minMetrics, maxMetrics = 1, 1
		case EventKindActivityDaily:
			minMetrics = 1
		case EventKindNutritionDaily:
			minMetrics, maxMetrics = 1, v2MaxNutritionMetrics
		}
		if len(req.Metrics) < minMetrics || len(req.Metrics) > maxMetrics {
			return nil, validationf("metrics count is out of range for this kind")
		}
		seen := map[string]bool{}
		for i := range req.Metrics {
			m := &req.Metrics[i]
			metricID := Str(m.MetricID)
			if metricID == "" {
				return nil, validationf("metricId is required")
			}
			def, ok := lookupMetricV2(metricID)
			if !ok {
				return nil, validationf("metricId is not a v2 registry metric")
			}
			if !v2MetricAllowed(kind, metricID) {
				return nil, validationf("metric is not valid for this kind")
			}
			if seen[metricID] {
				return nil, validationf("duplicate metricId")
			}
			seen[metricID] = true
			presence := Str(m.PresenceStatus)
			if !v2PresenceValid(presence) {
				return nil, validationf("presenceStatus is not in the v1 vocabulary")
			}
			if kind == EventKindBodyMass && (metricID != "weight" || presence != PresenceReported) {
				return nil, validationf("body_mass_observation requires a reported weight")
			}
			nv := NormalizedV2Value{MetricID: metricID, PresenceStatus: presence}
			if presence == PresenceReported {
				if m.ValueText == nil {
					return nil, validationf("reported metric requires a value")
				}
				if Str(m.Unit) != def.Unit {
					return nil, validationf("unit does not match the metric registry")
				}
				text, scaled, err := parseDecimalV2(*m.ValueText, def)
				if err != nil {
					return nil, err
				}
				nv.ValueText = text
				nv.ValueScaled = scaled
				u := def.Unit
				nv.Unit = &u
				s := def.Scale
				nv.Scale = &s
			} else {
				if m.ValueText != nil {
					return nil, validationf("non-reported metric must not carry a value")
				}
				if m.Unit != nil {
					return nil, validationf("non-reported metric must not carry a unit")
				}
			}
			out.Values = append(out.Values, nv)
		}
	}

	// Sleep stages (sleep only).
	if kind == EventKindSleepSession {
		if len(req.Stages) < 1 || len(req.Stages) > v2MaxStages {
			return nil, validationf("sleep_session requires 1..256 stages")
		}
		sessionStart := *out.StartUTC
		sessionEnd := *out.EndUTC
		var prev NormalizedV2Stage
		for i := range req.Stages {
			in := &req.Stages[i]
			if !v2StageValid(Str(in.Stage)) {
				return nil, validationf("stage is not in the closed sleep-stage set")
			}
			start, err := parseStrictUTCV2(Str(in.StartUtc))
			if err != nil {
				return nil, err
			}
			end, err := parseStrictUTCV2(Str(in.EndUtc))
			if err != nil {
				return nil, err
			}
			if !end.After(start) {
				return nil, validationf("stage endUtc must be after startUtc")
			}
			if start.Before(sessionStart) || end.After(sessionEnd) {
				return nil, validationf("stage must lie within the session span")
			}
			if i > 0 {
				if start.Before(prev.StartUTC) {
					return nil, validationf("stages must be sorted by startUtc")
				}
				if start.Before(prev.EndUTC) {
					return nil, validationf("stages must not overlap")
				}
			}
			out.Stages = append(out.Stages, NormalizedV2Stage{
				Stage: Str(in.Stage), StartUTC: start, EndUTC: end,
			})
			prev = NormalizedV2Stage{Stage: Str(in.Stage), StartUTC: start, EndUTC: end}
		}
	}
	return out, nil
}

func validateSourceV2(src *EventSourceInput) error {
	if src == nil {
		return validationf("source is required")
	}
	if Str(src.OriginSystem) != OriginHealthKit {
		return validationf("source.originSystem must be healthkit")
	}
	if Str(src.AcquiredVia) != AcquiredNativeIOSV2 {
		return validationf("source.acquiredVia must be native_ios_app")
	}
	if Str(src.DecoderID) != DecoderHealthKitIOS {
		return validationf("source.decoderId must be healthkit_ios")
	}
	if src.SourceBundleID != nil && len(*src.SourceBundleID) > MaxTextFieldLen {
		return validationf("source.sourceBundleId is too long")
	}
	if src.DeviceName != nil && len(*src.DeviceName) > MaxTextFieldLen {
		return validationf("source.deviceName is too long")
	}
	return nil
}

// validateExtensionsV2 enforces the bounded reported-only extensions
// subtree: at most 16 string->string entries, bounded keys/values
// (rune counts), and no reserved keys at any level (the raw scan already
// rejects reserved keys recursively; this re-checks is defense in depth
// for direct service callers).
func validateExtensionsV2(ext map[string]string) error {
	if len(ext) == 0 {
		return nil
	}
	if len(ext) > v2MaxExtensions {
		return validationf("extensions carry at most 16 entries")
	}
	for k, v := range ext {
		if len(k) == 0 || runeLen(k) > v2MaxExtKeyLen {
			return validationf("extensions key is out of bounds")
		}
		if runeLen(v) > v2MaxExtValueLen {
			return validationf("extensions value is out of bounds")
		}
		if forbiddenKeyNorms[normalizeKey(k)] {
			return validationf("extensions key is reserved")
		}
	}
	return nil
}

func runeLen(s string) int {
	n := 0
	for range s {
		n++
	}
	return n
}
