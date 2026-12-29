package health

import (
	"context"
	"encoding/json"
	"sort"
	"strings"
	"time"
)

// Tool is a typed, server-side, principal-scoped Health operation
// available to the AI layer (Slice 3). No tool accepts a
// principal/user_id/household_id argument: identity is always derived
// server-side (ADR 0013 D8 — the same rule the training registry
// applies, M13/ADR 0012 D8).
type Tool struct {
	Name        string
	Description string
	Run         func(ctx context.Context, args json.RawMessage) (any, error)
}

// ToolRegistry exposes the Health tool catalog over ReadService. Every
// query stays owner-scoped inside the SQL (ReadService contract); the
// registry adds the completeness envelope §5.2 mandates and the
// positive allowlist that keeps future tools unexposed until reviewed.
type ToolRegistry struct {
	Reads *ReadService
}

// contractVersion labels this registry's derivation for citations and
// insight invalidation (bump when a tool's computation changes).
const contractVersion = "health-ai-tools/1"

func (r *ToolRegistry) Execute(ctx context.Context, p Principal, name string, args json.RawMessage) (any, error) {
	if p.UserID == "" || p.HouseholdID == "" {
		return nil, validationf("principal incomplete")
	}
	for _, tool := range r.Tools(p) {
		if tool.Name == name {
			b := args
			if len(b) == 0 {
				b = json.RawMessage(`{}`)
			}
			return tool.Run(ctx, b)
		}
	}
	return nil, validationf("unknown tool %q", name)
}

func parseHealthToolArgs[T any](raw json.RawMessage) (T, error) {
	var out T
	if len(raw) == 0 {
		return out, nil
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return out, validationf("invalid tool arguments")
	}
	return out, nil
}

func withHealthMeta(data any, meta map[string]any) any {
	return map[string]any{"data": data, "completeness": meta}
}

// baseMeta is the shared §5.2 envelope: reads are live SQL (no sync
// lag), so the ingestion snapshot is "now" plus the newest event time
// the page carries, and the timezone basis is the frozen UTC/local
// pair every event stores.
func (r *ToolRegistry) baseMeta(page []EventSummary, now time.Time) map[string]any {
	meta := map[string]any{
		"ingestion_snapshot_at": now.UTC().Format(time.RFC3339Nano),
		"timezone_basis":        "UTC measured_at_utc; verbatim local + offset retained per event",
		"derivation_version":    1,
		"contract_version":      contractVersion,
		"distinct_day_count":    distinctDays(page),
		"incomplete_reasons":    []string{},
	}
	if len(page) > 0 && page[0].MeasuredAtUTC != nil {
		meta["covered_range"] = map[string]any{
			"from": page[len(page)-1].MeasuredAtUTC.UTC().Format(time.DateOnly),
			"to":   page[0].MeasuredAtUTC.UTC().Format(time.DateOnly),
		}
	} else {
		meta["covered_range"] = nil
	}
	return meta
}

func distinctDays(page []EventSummary) int {
	seen := map[string]bool{}
	for _, s := range page {
		if s.MeasuredAtUTC != nil {
			seen[s.MeasuredAtUTC.UTC().Format(time.DateOnly)] = true
		}
	}
	return len(seen)
}

// seriesMeta labels a SeriesResult: bucket keys, per-bucket counts,
// distinct days, excluded NULL-UTC points and truncation (§5.2).
func seriesMeta(res SeriesResult, now time.Time) map[string]any {
	canonUnit := any(nil)
	if res.CanonicalUnit != nil {
		canonUnit = *res.CanonicalUnit
	}
	meta := map[string]any{
		"kind":                     res.Kind,
		"canonical_unit":           canonUnit,
		"ingestion_snapshot_at":    now.UTC().Format(time.RFC3339Nano),
		"timezone_basis":           "UTC measured_at_utc; verbatim local retained per point",
		"derivation_version":       1,
		"contract_version":         contractVersion,
		"excluded_null_utc_points": res.ExcludedNullUtcPoints,
		"truncated":                res.Truncated,
		"buckets":                  []map[string]any{},
		"incomplete_reasons":       []string{},
	}
	buckets := make([]map[string]any, 0, len(res.Buckets))
	days := map[string]bool{}
	total := 0
	for _, b := range res.Buckets {
		bucketDays := map[string]bool{}
		for _, pt := range b.Points {
			days[pt.MeasuredAtUTC.UTC().Format(time.DateOnly)] = true
			bucketDays[pt.MeasuredAtUTC.UTC().Format(time.DateOnly)] = true
		}
		total += len(b.Points)
		buckets = append(buckets, map[string]any{
			"key":                  bucketKey(b.Bucket),
			"value_class":          b.Bucket.ValueClass,
			"calculation_location": b.Bucket.CalculationLocation,
			"calculator_id":        b.Bucket.CalculatorID,
			"origin_system":        b.Bucket.OriginSystem,
			"snapshot_disposition": b.Bucket.SnapshotDisposition,
			"point_count":          len(b.Points),
			"distinct_day_count":   len(bucketDays),
		})
	}
	meta["buckets"] = buckets
	meta["point_count"] = total
	meta["distinct_day_count"] = len(days)
	if total == 0 {
		meta["incomplete_reasons"] = []string{"insufficient_data"}
	}
	return meta
}

func bucketKey(b ComparabilityBucket) string {
	return strings.Join([]string{
		b.ValueClass, b.CalculationLocation, b.CalculatorID,
		b.OriginSystem, b.SnapshotDisposition,
	}, "|")
}

// detailMeta labels an EventDetail: the event's own provenance/versions
// plus every value's comparability fields (the frozen-bucket contract).
func detailMeta(d EventDetail, now time.Time) map[string]any {
	meta := map[string]any{
		"ingestion_snapshot_at": now.UTC().Format(time.RFC3339Nano),
		"event_id":              d.EventID,
		"contract_version":      d.ContractVersion,
		"derivation_version":    d.DerivationVersion,
		"normalization_version": d.NormalizationVersion,
		"timezone_basis":        "UTC measured_at_utc; verbatim local + offset retained",
		"values":                []map[string]any{},
		"incomplete_reasons":    []string{},
	}
	values := make([]map[string]any, 0, len(d.Values))
	for _, v := range d.Values {
		values = append(values, map[string]any{
			"kind":                 v.Kind,
			"value_class":          v.ValueClass,
			"presence_status":      v.PresenceStatus,
			"calculation_location": v.CalculationLocation,
			"calculator_id":        v.CalculatorID,
			"decoder_id":           v.DecoderID,
			"snapshot_disposition": d.Snapshot.Disposition,
		})
	}
	meta["values"] = values
	if d.Snapshot.Disposition == "" || d.Snapshot.Disposition == "missing" {
		meta["incomplete_reasons"] = append(meta["incomplete_reasons"].([]string), "profile_snapshot_missing")
	}
	return meta
}

// periodStats is one range's per-bucket summary for
// compare_health_periods (first/last/count/min/max; never combined
// across buckets, never narratively filled when empty).
type periodStats struct {
	From                string  `json:"from"`
	To                  string  `json:"to"`
	BucketKey           string  `json:"bucket_key,omitempty"`
	ValueClass          string  `json:"value_class,omitempty"`
	CalculationLocation string  `json:"calculation_location,omitempty"`
	CalculatorID        string  `json:"calculator_id,omitempty"`
	OriginSystem        string  `json:"origin_system,omitempty"`
	Points              int     `json:"points"`
	DistinctDays        int     `json:"distinct_days"`
	First               *string `json:"first,omitempty"`
	Last                *string `json:"last,omitempty"`
	MinScaled           *int64  `json:"min_scaled,omitempty"`
	MaxScaled           *int64  `json:"max_scaled,omitempty"`
	InsufficientData    bool    `json:"insufficient_data"`
}

// Tools returns the Health tool catalog bound to the resolved
// principal. The allowlist is positive: adding a tool never silently
// grants a new capability (the training registry's M13 posture).
func (r *ToolRegistry) Tools(p Principal) []Tool {
	s := r.Reads
	now := func() time.Time {
		if s != nil {
			return s.now()
		}
		return time.Now()
	}
	bound := func(fn func(context.Context, json.RawMessage) (any, error)) func(context.Context, json.RawMessage) (any, error) {
		return fn
	}
	tools := []Tool{
		{
			Name:        "list_health_measurements",
			Description: "List the owner's recent Health measurement events as bounded summaries with per-value class and presence status.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				a, err := parseHealthToolArgs[struct {
					Limit  int    `json:"limit"`
					Cursor string `json:"cursor"`
				}](args)
				if err != nil {
					return nil, err
				}
				limit := a.Limit
				if limit < 1 || limit > 50 {
					limit = 20
				}
				page, next, err := s.ListEvents(ctx, p, limit, a.Cursor)
				if err != nil {
					return nil, err
				}
				meta := r.baseMeta(page, now())
				meta["next_cursor_present"] = next != ""
				meta["page_size"] = len(page)
				return withHealthMeta(map[string]any{"events": page, "next_cursor": next}, meta), nil
			}),
		},
		{
			Name:        "get_health_measurement",
			Description: "One Health event in full owner-scoped detail: reported vs derived values labelled, frozen profile snapshot, quality flags.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				a, err := parseHealthToolArgs[struct {
					EventID string `json:"event_id"`
				}](args)
				if err != nil {
					return nil, err
				}
				if strings.TrimSpace(a.EventID) == "" {
					return nil, validationf("event_id required")
				}
				d, err := s.EventDetail(ctx, p, strings.TrimSpace(a.EventID))
				if err != nil {
					return nil, err
				}
				return withHealthMeta(d, detailMeta(d, now())), nil
			}),
		},
		{
			Name:        "health_trend",
			Description: "Owner-scoped canonical point series for one metric kind, grouped by comparability bucket (never silently combined); empty buckets are insufficient_data, never filled.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				a, err := parseHealthToolArgs[struct {
					Kind  string `json:"kind"`
					Limit int    `json:"limit"`
				}](args)
				if err != nil {
					return nil, err
				}
				kind := strings.TrimSpace(a.Kind)
				if kind == "" {
					kind = KindWeight // the v1 canonical health kind (ADR 0013 D5)
				}
				if _, ok := LookupMetric(kind); !ok {
					return nil, validationf("kind %q is not a v1 registry metric", kind)
				}
				limit := a.Limit
				if limit < 1 || limit > 200 {
					limit = 100
				}
				res, err := s.Series(ctx, p, kind, limit)
				if err != nil {
					return nil, err
				}
				return withHealthMeta(res, seriesMeta(res, now())), nil
			}),
		},
		{
			Name:        "health_period_summary",
			Description: "Counts, coverage and gaps over the owner's recent Health events — deterministic, no interpretation.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				a, err := parseHealthToolArgs[struct {
					Limit int `json:"limit"`
				}](args)
				if err != nil {
					return nil, err
				}
				limit := a.Limit
				if limit < 1 || limit > 50 {
					limit = 50
				}
				page, next, err := s.ListEvents(ctx, p, limit, "")
				if err != nil {
					return nil, err
				}
				byKind := map[string]map[string]int{}
				for _, ev := range page {
					for _, v := range ev.Values {
						if byKind[v.Kind] == nil {
							byKind[v.Kind] = map[string]int{}
						}
						byKind[v.Kind][v.PresenceStatus]++
					}
				}
				meta := r.baseMeta(page, now())
				meta["next_cursor_present"] = next != ""
				meta["event_count"] = len(page)
				gap := maxGapDays(page)
				if gap >= 0 {
					meta["max_gap_days"] = gap
				}
				return withHealthMeta(map[string]any{
					"event_count": len(page),
					"by_kind":     byKind,
					"gap_days":    gap,
				}, meta), nil
			}),
		},
		{
			Name:        "compare_health_periods",
			Description: "Two bounded date ranges for one kind: per-bucket first/last/count/min/max. A bucket change inside a range refuses with a labelled reason; an empty range is insufficient_data.",
			Run: bound(func(ctx context.Context, args json.RawMessage) (any, error) {
				a, err := parseHealthToolArgs[struct {
					Kind string `json:"kind"`
					From string `json:"from"`
					To   string `json:"to"`
				}](args)
				if err != nil {
					return nil, err
				}
				kind := strings.TrimSpace(a.Kind)
				if kind == "" {
					kind = KindWeight
				}
				def, ok := LookupMetric(kind)
				if !ok {
					return nil, validationf("kind %q is not a v1 registry metric", kind)
				}
				from, err := time.Parse(time.DateOnly, strings.TrimSpace(a.From))
				if err != nil {
					return nil, validationf("from must be a YYYY-MM-DD date")
				}
				to, err := time.Parse(time.DateOnly, strings.TrimSpace(a.To))
				if err != nil {
					return nil, validationf("to must be a YYYY-MM-DD date")
				}
				if to.Before(from) {
					return nil, validationf("to must not precede from")
				}
				if to.Sub(from) > 366*24*time.Hour {
					return nil, validationf("range must not exceed 366 days")
				}
				res, err := s.Series(ctx, p, kind, 200)
				if err != nil {
					return nil, err
				}
				out := map[string]any{"kind": kind, "canonical_unit": def.Unit}
				reasons := []string{}
				// Range B starts at an optional caller-supplied
				// "range_b_from"; absent that, the preceding 30-day
				// window (bounded, documented — no invented ranges).
				rangeBFrom := from.AddDate(0, 0, -30)
				if a2, ok := secondRange(args); ok {
					if t, err := time.Parse(time.DateOnly, a2); err == nil {
						rangeBFrom = t
					}
				}
				statsA, refused, why := rangeStats(res, from, to)
				statsB, refusedB, whyB := rangeStats(res, rangeBFrom, to)
				out["range_a"] = statsA
				out["range_b"] = statsB
				out["range_b_from"] = rangeBFrom.UTC().Format(time.DateOnly)
				if refused || refusedB {
					out["refused"] = true
					out["reason"] = why
					if refusedB && !refused {
						out["reason"] = whyB
					}
				} else {
					out["refused"] = false
				}
				if statsA.InsufficientData || statsB.InsufficientData {
					reasons = append(reasons, "insufficient_data")
				}
				meta := seriesMeta(res, now())
				meta["requested_range"] = map[string]any{
					"range_a": []string{from.UTC().Format(time.DateOnly), to.UTC().Format(time.DateOnly)},
					"range_b": []string{rangeBFrom.UTC().Format(time.DateOnly), to.UTC().Format(time.DateOnly)},
				}
				meta["incomplete_reasons"] = reasons
				return withHealthMeta(out, meta), nil
			}),
		},
	}
	readOnly := map[string]bool{
		"list_health_measurements": true, "get_health_measurement": true,
		"health_trend": true, "health_period_summary": true,
		"compare_health_periods": true,
	}
	out := make([]Tool, 0, len(readOnly))
	for _, tool := range tools {
		if readOnly[tool.Name] {
			out = append(out, tool)
		}
	}
	return out
}

// secondRange extracts an optional "range_b_from" argument (the second
// range's start) without a strict-schema decoder — compare_health_periods
// keeps its arg shape backward compatible.
func secondRange(args json.RawMessage) (string, bool) {
	var probe struct {
		RangeBFrom string `json:"range_b_from"`
	}
	if err := json.Unmarshal(args, &probe); err != nil {
		return "", false
	}
	return strings.TrimSpace(probe.RangeBFrom), probe.RangeBFrom != ""
}

// rangeStats summarises one date range for one kind, per bucket.
// Grouping follows the Series' own bucket identity (never re-derived):
// points from more than one bucket inside the range refuse (single
// bucket per range, §5.1); an empty range reports insufficient_data,
// never a filled narrative.
func rangeStats(res SeriesResult, from, to time.Time) (periodStats, bool, string) {
	fromUTC := from.UTC()
	toUTC := to.UTC().Add(24 * time.Hour) // inclusive end date
	type acc struct {
		bucket      ComparabilityBucket
		key         string
		days        map[string]bool
		min, max    *int64
		first, last *time.Time
		count       int
	}
	accs := make([]*acc, len(res.Buckets))
	nonEmpty := []int{}
	for bi, bs := range res.Buckets {
		a := &acc{bucket: bs.Bucket, key: bucketKey(bs.Bucket), days: map[string]bool{}}
		accs[bi] = a
		for _, pt := range bs.Points {
			day := pt.MeasuredAtUTC.UTC()
			if day.Before(fromUTC) || !day.Before(toUTC) {
				continue
			}
			a.count++
			a.days[day.Format(time.DateOnly)] = true
			if a.first == nil || day.Before(*a.first) {
				t := day
				a.first = &t
			}
			if a.last == nil || day.After(*a.last) {
				t := day
				a.last = &t
			}
			v := pt.ValueScaled
			if a.min == nil || v < *a.min {
				a.min = &v
			}
			if a.max == nil || v > *a.max {
				a.max = &v
			}
		}
		if a.count > 0 {
			nonEmpty = append(nonEmpty, bi)
		}
	}
	if len(nonEmpty) > 1 {
		keys := make([]string, 0, len(nonEmpty))
		for _, bi := range nonEmpty {
			keys = append(keys, accs[bi].key)
		}
		return periodStats{InsufficientData: true}, true,
			"bucket_change_in_range: " + strings.Join(keys, " vs ")
	}
	if len(nonEmpty) == 0 {
		return periodStats{
			From: fromUTC.Format(time.DateOnly), To: toUTC.Add(-24 * time.Hour).Format(time.DateOnly),
			InsufficientData: true,
		}, false, ""
	}
	a := accs[nonEmpty[0]]
	st := periodStats{
		From:      fromUTC.Format(time.DateOnly),
		To:        toUTC.Add(-24 * time.Hour).Format(time.DateOnly),
		BucketKey: a.key, ValueClass: a.bucket.ValueClass,
		CalculationLocation: a.bucket.CalculationLocation,
		CalculatorID:        a.bucket.CalculatorID,
		OriginSystem:        a.bucket.OriginSystem,
		Points:              a.count,
		DistinctDays:        len(a.days),
		MinScaled:           a.min,
		MaxScaled:           a.max,
	}
	if a.first != nil {
		s := a.first.Format(time.DateOnly)
		st.First = &s
	}
	if a.last != nil {
		s := a.last.Format(time.DateOnly)
		st.Last = &s
	}
	return st, false, ""
}

// maxGapDays returns the largest gap (days) between consecutive
// measured days of a page, or -1 when the page has <2 distinct days.
func maxGapDays(page []EventSummary) int {
	days := map[string]bool{}
	for _, s := range page {
		if s.MeasuredAtUTC != nil {
			days[s.MeasuredAtUTC.UTC().Format(time.DateOnly)] = true
		}
	}
	sorted := make([]string, 0, len(days))
	for d := range days {
		sorted = append(sorted, d)
	}
	if len(sorted) < 2 {
		return -1
	}
	sort.Strings(sorted)
	max := 0
	for i := 1; i < len(sorted); i++ {
		a, err1 := time.Parse(time.DateOnly, sorted[i-1])
		b, err2 := time.Parse(time.DateOnly, sorted[i])
		if err1 != nil || err2 != nil {
			continue
		}
		if gap := int(b.Sub(a).Hours() / 24); gap > max {
			max = gap
		}
	}
	return max
}
