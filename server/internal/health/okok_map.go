package health

import (
	"crypto/sha1" //nolint:gosec // UUIDv5 name hashing (RFC 4122), not security
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
)

// OkOK cloud → canonical event mapping (ADR 0016 D4/D5). The
// mapper builds the same MeasureEventRequest shape the strict
// decoder produces (ValueText/ValueRaw views included) so the
// canonical pipeline — validation, fingerprint, store — is shared
// verbatim with the openScale push path.

// OkokSkipReason classifies records the mapper refuses to import.
// Skips are counted by sync and never stored (ADR 0016 D7).
type OkokSkipReason string

const (
	OkokSkipRoleMismatch OkokSkipReason = "role_mismatch"
	OkokSkipMissingID    OkokSkipReason = "missing_id"
	OkokSkipZeroWeight   OkokSkipReason = "zero_weight"
	OkokSkipBadTimestamp OkokSkipReason = "bad_timestamp"
	OkokSkipDateOnlyTime OkokSkipReason = "date_only_timestamp"
)

// okokCloudNamespace is the fixed UUIDv5 namespace for cloud event
// ids (name: "okok_cloud:<role_id>:<cloud_id>").
const okokCloudNamespace = "5c1a9e20-7b3d-4f1a-9c2e-0d4a6b8e1f30"

func okokCloudEventID(roleID, cloudID int64) string {
	ns, _ := hex.DecodeString(strings.ReplaceAll(okokCloudNamespace, "-", ""))
	h := sha1.New()
	h.Write(ns)
	h.Write([]byte(fmt.Sprintf("okok_cloud:%d:%d", roleID, cloudID)))
	sum := h.Sum(nil)
	sum[6] = (sum[6] & 0x0f) | 0x50 // version 5
	sum[8] = (sum[8] & 0x3f) | 0x80 // variant 10
	return fmt.Sprintf("%x-%x-%x-%x-%x", sum[0:4], sum[4:6], sum[6:8], sum[8:10], sum[10:16])
}

func okokFloatText(f float64) string {
	return strconv.FormatFloat(f, 'f', -1, 64)
}

func sp(s string) *string { return &s }

func okokValue(kind, presence, text, unit, loc, calc, dec string) MetricValueInput {
	v := MetricValueInput{
		Kind:                sp(kind),
		PresenceStatus:      sp(presence),
		CalculationLocation: sp(loc),
		CalculatorID:        sp(calc),
		DecoderID:           sp(dec),
	}
	if text != "" {
		v.ValueText = sp(text)
		v.ValueRaw = json.RawMessage(strconv.Quote(text))
	}
	if unit != "" {
		v.Unit = sp(unit)
	}
	return v
}

func okokNonReported(kind, presence string) MetricValueInput {
	return okokValue(kind, presence, "", "", CalcNone, CalculatorNone, DecoderOkokCloudAPI)
}

// okokComposition maps one vendor float: non-positive/non-finite
// (and out-of-domain percents) are sentinel-missing, never values.
func okokComposition(kind string, f float64, unit string, percent bool) MetricValueInput {
	if math.IsNaN(f) || math.IsInf(f, 0) || f <= 0 || (percent && f > 100) {
		return okokNonReported(kind, PresenceSentinelMissing)
	}
	return okokValue(kind, PresenceReported, okokFloatText(f), unit,
		CalcVendorCloud, CalculatorOkokCloud, DecoderOkokCloudAPI)
}

type okokTimeKind int

const (
	okokTimeBad okokTimeKind = iota
	okokTimeDateOnly
	okokTimeNaive
	okokTimeZoned
)

// parseOkokTime classifies the vendor weight_time string
// defensively (live format verification pending, ADR 0016). Zoned
// forms yield the instant plus verbatim local wall text and
// offset; naive forms yield wall text only (no zone is asserted).
func parseOkokTime(s string) (instant *time.Time, local string, offset *int64, kind okokTimeKind) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, "", nil, okokTimeBad
	}
	if _, err := time.Parse("2006-01-02", s); err == nil {
		return nil, "", nil, okokTimeDateOnly
	}
	// Zoned: RFC3339 forms (space separator tolerated).
	zoned := strings.Replace(s, " ", "T", 1)
	if t, err := time.Parse(time.RFC3339Nano, zoned); err == nil {
		utc := t.UTC()
		_, off := t.Zone()
		off64 := int64(off)
		return &utc, formatOkokWall(t), &off64, okokTimeZoned
	}
	// Zoned without colon in the offset ("...-0700").
	for _, layout := range []string{"2006-01-02 15:04:05.999999999-0700", "2006-01-02T15:04:05.999999999-0700"} {
		if t, err := time.Parse(layout, s); err == nil {
			utc := t.UTC()
			_, off := t.Zone()
			off64 := int64(off)
			return &utc, formatOkokWall(t), &off64, okokTimeZoned
		}
	}
	// Naive wall-clock forms.
	layouts := []string{
		"2006-01-02 15:04:05.999999999",
		"2006-01-02T15:04:05.999999999",
		"2006-01-02 15:04:05",
		"2006-01-02T15:04:05",
		"2006-01-02 15:04",
		"2006-01-02T15:04",
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, s); err == nil {
			return nil, formatOkokWall(t), nil, okokTimeNaive
		}
	}
	return nil, "", nil, okokTimeBad
}

func formatOkokWall(t time.Time) string {
	if t.Nanosecond() == 0 {
		return t.Format("2006-01-02T15:04:05")
	}
	return t.Format("2006-01-02T15:04:05.999999999")
}

// MapOkokMeasurement converts one cloud record for the linked role
// into a canonical ingestion request. A nil request with a reason
// means "skip and count" (ADR 0016 D6/D7). timezone is the linked
// household's stored IANA zone: naive vendor wall times are
// attributed to it (recorded basis, ADR 0016 addendum 2026-12-14 —
// live probe showed naive local datetimes); "" leaves them unzoned.
func MapOkokMeasurement(raw OkokRawMeasurement, linkedRoleID int64, timezone string) (*MeasureEventRequest, OkokSkipReason) {
	if raw.ID == 0 {
		return nil, OkokSkipMissingID
	}
	if raw.RoleID != 0 && raw.RoleID != linkedRoleID {
		return nil, OkokSkipRoleMismatch
	}
	if math.IsNaN(raw.WeightKg) || math.IsInf(raw.WeightKg, 0) || raw.WeightKg <= 0 {
		return nil, OkokSkipZeroWeight
	}
	instant, local, offset, tk := parseOkokTime(raw.WeightTime)
	switch tk {
	case okokTimeBad:
		return nil, OkokSkipBadTimestamp
	case okokTimeDateOnly:
		return nil, OkokSkipDateOnlyTime
	}

	contract := "1.0"
	eventID := okokCloudEventID(linkedRoleID, raw.ID)
	req := &MeasureEventRequest{
		ContractVersion: sp(contract),
		EventID:         sp(eventID),
	}
	if instant != nil {
		req.MeasuredInstant = sp(instant.Format(time.RFC3339Nano))
	}
	req.MeasuredLocal = sp(local)
	req.MeasuredOffsetSeconds = offset
	if instant == nil && tk == okokTimeNaive && strings.TrimSpace(timezone) != "" {
		req.MeasuredTimezone = sp(strings.TrimSpace(timezone))
	}

	// Snapshot: complete provider profile only; otherwise nil
	// (server assigns the honest `missing` disposition).
	if raw.AgeYears > 0 && raw.HeightCm > 0 && raw.SexKnown {
		sex := SexFemale
		if raw.SexMale {
			sex = SexMale
		}
		heightText := strconv.FormatInt(raw.HeightCm, 10)
		req.ProfileSnapshot = &ProfileSnapshotInput{
			AgeYears:            &raw.AgeYears,
			SexCategory:         sp(sex),
			SexEncoding:         sp(SexEncodingBoolMale),
			HeightText:          sp(heightText),
			HeightValueRaw:      json.RawMessage(strconv.Quote(heightText)),
			HeightUnit:          sp("cm"),
			ProfileConfigStatus: sp(ProfileUserConfigured),
		}
	}

	req.Values = []MetricValueInput{
		okokValue(KindWeight, PresenceReported, okokFloatText(raw.WeightKg), "kg",
			CalcNone, CalculatorNone, DecoderOkokCloudAPI),
		okokNonReported(KindImpedance, PresenceMissing),
		okokComposition(KindBodyFatPercent, raw.FatPct, "%", true),
		okokComposition(KindWaterPercent, raw.WaterPct, "%", true),
		okokNonReported(KindMusclePercent, PresenceMissing),
		okokNonReported(KindProteinPercent, PresenceMissing),
		okokComposition(KindBoneMass, raw.BoneKg, "kg", false),
		okokNonReported(KindLeanBodyMass, PresenceMissing),
		okokComposition(KindBasalMetabolicRate, raw.Metabolism, "kcal", false),
		okokComposition(KindVisceralFatIndex, raw.VisceralFat, "", false),
	}
	// metabolic_age: integer grammar; non-integral vendor floats
	// are sentinel-missing, never rounded into a fact.
	if raw.BodyAge > 0 && !math.IsNaN(raw.BodyAge) && !math.IsInf(raw.BodyAge, 0) &&
		raw.BodyAge == math.Trunc(raw.BodyAge) {
		req.Values = append(req.Values, okokValue(KindMetabolicAge, PresenceReported,
			strconv.FormatFloat(raw.BodyAge, 'f', 0, 64), "",
			CalcVendorCloud, CalculatorOkokCloud, DecoderOkokCloudAPI))
	} else {
		req.Values = append(req.Values, okokNonReported(KindMetabolicAge, PresenceSentinelMissing))
	}

	// Unmapped provider fields ride bounded extensions (ADR 0016 D4):
	// preserved verbatim, never canonical values.
	ext := map[string]any{}
	if raw.MuscleKg != 0 && !math.IsNaN(raw.MuscleKg) && !math.IsInf(raw.MuscleKg, 0) {
		ext["muscleKg"] = json.RawMessage(okokFloatText(raw.MuscleKg))
	}
	if raw.BMI != 0 && !math.IsNaN(raw.BMI) && !math.IsInf(raw.BMI, 0) {
		ext["bmi"] = json.RawMessage(okokFloatText(raw.BMI))
	}
	if raw.Score != 0 {
		ext["score"] = json.RawMessage(strconv.FormatInt(raw.Score, 10))
	}
	if len(ext) > 0 {
		wrapped := map[string]any{"okok_cloud": ext}
		if b, err := marshalJSON(wrapped); err == nil {
			req.Extensions = b
		}
	}

	return req, ""
}
