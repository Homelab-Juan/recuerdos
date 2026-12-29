package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"recuerdos/internal/health"
	"recuerdos/internal/training"
)

// compare_training_health_periods is the ADR 0020 side-by-side bundle:
// independent Training + Health blocks with their own metrics,
// provenance and completeness metadata, aligned by date ranges only.
// No merged metric, no pooled context, no causal claim; an unavailable
// domain is omitted-and-labelled, never filled narratively.
func (s *Service) compareTrainingHealthPeriods(ctx context.Context, pTraining training.Principal, pHealth health.Principal, args json.RawMessage) (any, error) {
	var a struct {
		Kind string `json:"kind"`
	}
	if len(strings.TrimSpace(string(args))) > 0 {
		if err := json.Unmarshal(args, &a); err != nil {
			return nil, fmt.Errorf("%w: invalid bundle arguments", ErrValidation)
		}
	}
	kind := strings.TrimSpace(a.Kind)
	if kind == "" {
		kind = health.KindWeight
	}
	out := map[string]any{
		"alignment": "date ranges only — independent blocks, no merged metric (ADR 0020)",
	}
	domains := []string{}
	reasons := []string{}

	// Training block: the weekly summary with its own envelope.
	if s.training != nil {
		raw, err := s.training.Execute(ctx, pTraining, "weekly_summary", json.RawMessage("{}"))
		if err == nil {
			out["training"] = raw
			domains = append(domains, "training")
		} else {
			reasons = append(reasons, "training_unavailable")
		}
	} else {
		reasons = append(reasons, "training_unavailable")
	}

	// Health block: period summary + the kind's trend, each carrying
	// its own completeness envelope (§5.2 health requirements).
	if s.health != nil {
		block := map[string]any{}
		if summaryRaw, err := s.health.Execute(ctx, pHealth, "health_period_summary", json.RawMessage("{}")); err == nil {
			block["period_summary"] = summaryRaw
		} else {
			reasons = append(reasons, "health_summary_unavailable")
		}
		if trendRaw, err := s.health.Execute(ctx, pHealth, "health_trend", toolArgs(healthTrendArgs{Kind: kind, Limit: 100})); err == nil {
			block["trend"] = trendRaw
		} else {
			reasons = append(reasons, "health_trend_unavailable")
		}
		if len(block) > 0 {
			out["health"] = block
			domains = append(domains, "health")
		}
	} else {
		reasons = append(reasons, "health_unavailable")
	}

	meta := map[string]any{
		"domains":            domains,
		"alignment":          "date_ranges_only",
		"incomplete_reasons": reasons,
	}
	return withMeta(out, meta), nil
}
