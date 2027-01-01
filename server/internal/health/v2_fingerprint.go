package health

// ADR 0035 v2 fingerprint: domain-separated SHA-256 over canonical JSON
// of the strictly decoded event, excluding only clientCreatedAt — the
// same identity rules as v1 (key order and insignificant whitespace
// cannot change identity; decimal-string spelling can), applied to the
// v2 shape. The v1 Fingerprint/fingerprintPrefix are untouched.

import (
	"crypto/sha256"
	"encoding/hex"
	"sort"
)

// fingerprintPrefixV2 is the v2 domain separator (ADR 0035 §1).
const fingerprintPrefixV2 = "health.event.create/1\n"

// FingerprintEventV2 is the frozen v2 event fingerprint.
func FingerprintEventV2(req *EventCreateRequest) string {
	canonical := encodeCanonical(canonicalEventRequestV2(req))
	h := sha256.New()
	h.Write([]byte(fingerprintPrefixV2))
	h.Write(canonical)
	return hex.EncodeToString(h.Sum(nil))
}

// canonicalEventRequestV2 builds the identity-bearing view of the v2
// DTO with absent ≡ null for every field (the v1 canonicalization
// rule). clientCreatedAt is deliberately excluded. Metrics are sorted
// by metric id for canonical equality (duplicate ids reject in
// validation, so the order is total); stage spans keep their delivered
// order because the sequence is semantic (and validation already
// requires sorted, non-overlapping spans).
func canonicalEventRequestV2(req *EventCreateRequest) map[string]any {
	var source any
	if req.Source != nil {
		s := req.Source
		source = map[string]any{
			"originSystem":   strPtr(s.OriginSystem),
			"acquiredVia":    strPtr(s.AcquiredVia),
			"decoderId":      strPtr(s.DecoderID),
			"sourceBundleId": strPtr(s.SourceBundleID),
			"deviceName":     strPtr(s.DeviceName),
		}
	}

	var metrics any
	if req.Metrics != nil {
		list := make([]map[string]any, 0, len(req.Metrics))
		for i := range req.Metrics {
			m := &req.Metrics[i]
			list = append(list, map[string]any{
				"metricId":       strPtr(m.MetricID),
				"presenceStatus": strPtr(m.PresenceStatus),
				"unit":           strPtr(m.Unit),
				// Value tokens are strings or absent at fingerprint
				// time: the decoder rejects every non-string token.
				"value": strPtr(m.ValueText),
			})
		}
		sort.SliceStable(list, func(i, j int) bool {
			return strPtrKey(list[i]["metricId"]) < strPtrKey(list[j]["metricId"])
		})
		// writeCanonical only renders []any: hand it the untyped slice
		// or the whole array silently canonicalizes to null.
		anyList := make([]any, 0, len(list))
		for _, m := range list {
			anyList = append(anyList, m)
		}
		metrics = anyList
	}

	var stages any
	if req.Stages != nil {
		list := make([]map[string]any, 0, len(req.Stages))
		for i := range req.Stages {
			st := &req.Stages[i]
			list = append(list, map[string]any{
				"stage":    strPtr(st.Stage),
				"startUtc": strPtr(st.StartUtc),
				"endUtc":   strPtr(st.EndUtc),
			})
		}
		anyList := make([]any, 0, len(list))
		for _, st := range list {
			anyList = append(anyList, st)
		}
		stages = anyList
	}

	var extensions any
	if req.Extensions != nil {
		// encoding/json sorts map keys; encodeCanonical sorts them
		// bytewise here regardless (ADR 0035: extensions map encoded
		// with sorted keys).
		ext := make(map[string]any, len(req.Extensions))
		for k, v := range req.Extensions {
			ext[k] = v
		}
		extensions = ext
	}

	var offsetSeconds any
	if req.OffsetSeconds != nil {
		offsetSeconds = *req.OffsetSeconds
	}

	return map[string]any{
		"contractVersion": strPtr(req.ContractVersion),
		"eventId":         strPtr(req.EventID),
		"kind":            strPtr(req.Kind),
		"timezone":        strPtr(req.Timezone),
		"offsetSeconds":   offsetSeconds,
		"source":          source,
		"measuredAtUtc":   strPtr(req.MeasuredAtUtc),
		"startUtc":        strPtr(req.StartUtc),
		"endUtc":          strPtr(req.EndUtc),
		"localDate":       strPtr(req.LocalDate),
		"activityType":    strPtr(req.ActivityType),
		"metrics":         metrics,
		"stages":          stages,
		"extensions":      extensions,
		// clientCreatedAt deliberately excluded (ADR 0035 §1).
	}
}

// strPtrKey renders a canonical-map value as a sort key. strPtr stores
// dereferenced strings (or nil), so handle both the string and *string
// spellings; anything else sorts as the empty string.
func strPtrKey(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case *string:
		if t != nil {
			return *t
		}
	}
	return ""
}
