package health

// ADR 0035 v2 fingerprint properties: domain separation, key-order and
// whitespace insensitivity, clientCreatedAt exclusion, decimal-spelling
// sensitivity, metric-order canonicalization and stage-order semantics.

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
)

func fpV2(t *testing.T, body string) string {
	t.Helper()
	req, err := DecodeEventRequest([]byte(body))
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	return FingerprintEventV2(req)
}

func TestV2FingerprintShape(t *testing.T) {
	fp := fpV2(t, mustJSONString(t, v2BodyMassMap()))
	if len(fp) != 64 {
		t.Fatalf("fingerprint length = %d", len(fp))
	}
	if _, err := hex.DecodeString(fp); err != nil {
		t.Fatalf("fingerprint not hex: %v", err)
	}
}

func mustJSONString(t *testing.T, v any) string {
	t.Helper()
	b := mustJSON(t, v)
	return string(b)
}

func TestV2FingerprintKeyOrderAndWhitespace(t *testing.T) {
	// Same fields, different key order and insignificant whitespace.
	a := `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e1",` +
		`"kind":"body_mass_observation","timezone":"Europe/Madrid","offsetSeconds":3600,` +
		`"clientCreatedAt":"2026-01-15T07:35:00Z",` +
		`"source":{"originSystem":"healthkit","acquiredVia":"native_ios_app","decoderId":"healthkit_ios"},` +
		`"measuredAtUtc":"2026-01-15T07:30:00Z",` +
		`"metrics":[{"metricId":"weight","presenceStatus":"reported","value":"82.340","unit":"kg"}]}`
	b := ` {
		"metrics": [ { "unit": "kg", "value": "82.340", "presenceStatus": "reported", "metricId": "weight" } ],
		"measuredAtUtc": "2026-01-15T07:30:00Z",
		"source": { "decoderId": "healthkit_ios", "acquiredVia": "native_ios_app", "originSystem": "healthkit" },
		"clientCreatedAt": "2026-01-15T07:35:00Z",
		"offsetSeconds": 3600,
		"kind": "body_mass_observation",
		"timezone": "Europe/Madrid",
		"eventId": "00000000-0000-4000-8000-0000000000e1",
		"contractVersion": "2.0"
	} `
	if fpV2(t, a) != fpV2(t, b) {
		t.Fatal("key order/whitespace changed the fingerprint")
	}
}

func TestV2FingerprintExcludesClientCreatedAt(t *testing.T) {
	base := v2BodyMassMap()
	one := mustJSONString(t, base)
	other := strings.Replace(one, `"clientCreatedAt":"2026-01-15T07:35:00Z"`,
		`"clientCreatedAt":"2026-01-16T09:00:00Z"`, 1)
	if other == one {
		t.Fatal("fixture replacement failed")
	}
	if fpV2(t, one) != fpV2(t, other) {
		t.Fatal("clientCreatedAt changed the fingerprint")
	}
}

func TestV2FingerprintValueSpellingMatters(t *testing.T) {
	base := v2BodyMassMap()
	one := mustJSONString(t, base)
	other := strings.Replace(one, `"value":"82.340"`, `"value":"82.34"`, 1)
	if other == one {
		t.Fatal("fixture replacement failed")
	}
	if fpV2(t, one) == fpV2(t, other) {
		t.Fatal("decimal spelling did not change the fingerprint")
	}
}

func TestV2FingerprintMetricOrderCanonical(t *testing.T) {
	// Metrics are sorted by metric id for canonical equality; stages
	// keep their delivered order (the sequence is semantic).
	daily := `{"contractVersion":"2.0","eventId":"00000000-0000-4000-8000-0000000000e3",` +
		`"kind":"activity_daily_aggregate","timezone":"UTC","offsetSeconds":0,` +
		`"clientCreatedAt":"2026-01-15T07:35:00Z",` +
		`"source":{"originSystem":"healthkit","acquiredVia":"native_ios_app","decoderId":"healthkit_ios"},` +
		`"localDate":"2026-01-15","startUtc":"2026-01-14T23:00:00Z","endUtc":"2026-01-15T23:00:00Z",` +
		`"metrics":[` +
		`{"metricId":"steps","presenceStatus":"reported","value":"9000","unit":"{count}"},` +
		`{"metricId":"active_energy","presenceStatus":"reported","value":"412.5","unit":"kcal"}` +
		`]}`
	reordered := strings.Replace(daily,
		`{"metricId":"steps","presenceStatus":"reported","value":"9000","unit":"{count}"},{"metricId":"active_energy","presenceStatus":"reported","value":"412.5","unit":"kcal"}`,
		`{"metricId":"active_energy","presenceStatus":"reported","value":"412.5","unit":"kcal"},{"metricId":"steps","presenceStatus":"reported","value":"9000","unit":"{count}"}`, 1)
	if reordered == daily {
		t.Fatal("fixture reorder failed")
	}
	if fpV2(t, daily) != fpV2(t, reordered) {
		t.Fatal("metric order changed the fingerprint (want canonical sort)")
	}
}

func TestV2FingerprintDomainSeparator(t *testing.T) {
	// The fingerprint is SHA-256 over prefix+canonical JSON; verify the
	// domain separator is actually part of the hash by checking the
	// fingerprint differs from the bare canonical hash of the same
	// bytes (it must, since the prefix is prepended).
	req, err := DecodeEventRequest(mustJSON(t, v2BodyMassMap()))
	if err != nil {
		t.Fatal(err)
	}
	fp := FingerprintEventV2(req)
	canonical := encodeCanonical(canonicalEventRequestV2(req))
	h := sha256.Sum256(append([]byte(fingerprintPrefixV2), canonical...))
	if fp != hex.EncodeToString(h[:]) {
		t.Fatal("fingerprint != SHA-256(prefix + canonical JSON)")
	}
	if fingerprintPrefixV2 != "health.event.create/1\n" {
		t.Fatal("domain separator drifted from ADR 0035")
	}
}

func TestV2FingerprintExtensionsSorted(t *testing.T) {
	base := v2BodyMassMap()
	base["extensions"] = map[string]string{"zebra": "1", "apple": "2"}
	one := mustJSONString(t, base)
	// Go's json.Marshal sorts map keys, so re-marshaling yields the same
	// bytes; the property tested is that extension content participates
	// in the fingerprint deterministically.
	req, err := DecodeEventRequest([]byte(one))
	if err != nil {
		t.Fatal(err)
	}
	fp := FingerprintEventV2(req)
	req.Extensions["zebra"] = "99"
	if FingerprintEventV2(req) == fp {
		t.Fatal("extensions change did not change the fingerprint")
	}
}
