package ai

import (
	"context"
	"encoding/json"
	"fmt"

	"recuerdos/internal/health"
	"recuerdos/internal/opengym"
	"recuerdos/internal/training"
)

// ToolProvider is the seam over a domain ToolRegistry — Training today
// (Slice 2a), finance/health in later slices. training.ToolRegistry
// satisfies it directly: Execute returns the {data, completeness}
// envelope (ai_tools.go withMeta), and the registry's Tools() allowlist
// is positive, so write tools stay unexposed until a reviewed
// proposal-and-confirmation design lands (M13 boundary).
type ToolProvider interface {
	Tools(p training.Principal) []training.Tool
	Execute(ctx context.Context, p training.Principal, name string, args json.RawMessage) (any, error)
}

// HealthToolProvider is the Slice-3 seam over the Health tool registry;
// health.ToolRegistry satisfies it directly (same {data, completeness}
// envelope and positive-allowlist posture as training).
type HealthToolProvider interface {
	Tools(p health.Principal) []health.Tool
	Execute(ctx context.Context, p health.Principal, name string, args json.RawMessage) (any, error)
}

// OpenGymToolProvider is the ADR 0026 S5a seam over the openGym tool
// registry — the 13-read/6-write catalog over the engine's state
// document; opengym.ToolRegistry satisfies it directly (same envelope,
// same positive allowlist). The registry ships the whole catalog; the
// write tools' exposure belongs to the orchestrator's
// proposal-and-confirmation design (S5b), which selects them per
// answer — the seam carries them from the day the router plans them.
type OpenGymToolProvider interface {
	Tools(p opengym.Principal) []opengym.Tool
	Execute(ctx context.Context, p opengym.Principal, name string, args json.RawMessage) (any, error)
}

// withMeta wraps a tool payload with its completeness envelope — the
// {data, completeness} shape every domain registry returns; the
// cross-domain bundle composes its result the same way.
func withMeta(data any, meta map[string]any) any {
	return map[string]any{"data": data, "completeness": meta}
}

// splitToolResult unwraps a registry {data, completeness} envelope into a
// ToolResult. An unrecognised shape passes through as Data (defensive:
// the envelope contract is owned by the registry, not by this package).
func splitToolResult(name string, raw any) ToolResult {
	if m, ok := raw.(map[string]any); ok {
		if data, has := m["data"]; has {
			meta, _ := m["completeness"].(map[string]any)
			return ToolResult{Name: name, Data: data, Meta: meta}
		}
	}
	return ToolResult{Name: name, Data: raw}
}

// citationLabels extracts citation labels from completeness metadata:
// derivation/contract versions, covered-window count and truncation
// flags. Labels only — never payloads (SECURITY §8): citations are scope
// labels the answer can be traced to, not records themselves.
func citationLabels(meta map[string]any) []string {
	if len(meta) == 0 {
		return nil
	}
	var out []string
	add := func(key, format string) {
		if v, ok := meta[key]; ok && v != nil {
			out = append(out, fmt.Sprintf(format, v))
		}
	}
	add("derivation_version", "derivation_version=%v")
	add("contract_version", "contract_version=%v")
	if w, ok := meta["covered_windows"]; ok && w != nil {
		switch cw := w.(type) {
		case []any:
			out = append(out, fmt.Sprintf("covered_windows=%d", len(cw)))
		case []training.CoveredWindow:
			// The registry's in-memory shape (no JSON round-trip in 2a):
			// count it, never dump the structs (review L5).
			out = append(out, fmt.Sprintf("covered_windows=%d", len(cw)))
		default:
			out = append(out, fmt.Sprintf("covered_windows=%v", w))
		}
	}
	if b, ok := meta["truncated"].(bool); ok && b {
		out = append(out, "truncated=true")
	}
	if b, ok := meta["metadata_incomplete"].(bool); ok && b {
		out = append(out, "metadata_incomplete=true")
	}
	return out
}
