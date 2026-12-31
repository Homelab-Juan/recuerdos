// context_budget_test.go — the complete prompt budget tests (ADR 0032
// D3/D4): the versioned conservative estimator (calibration constants,
// the multibyte floor), the budget's every-component + framing
// coverage (the exact serialized wire shape), the deployment cap
// overriding the provider's capacity, the fits/waterline verdicts, the
// configurable ratios' validation and the env parser's fail-closed
// shape.
package ai

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

// ---------- the estimator ----------

// TestConservativeEstimatorVersion pins the calibration's identity: the
// accounting row stores it with every estimate (D3), so it must be
// stable and explicit.
func TestConservativeEstimatorVersion(t *testing.T) {
	est := ConservativeTokenEstimator{}
	if got := est.Version(); got != ContextEstimatorVersion {
		t.Errorf("Version() = %q, want %q", got, ContextEstimatorVersion)
	}
	if ContextEstimatorVersion == "" {
		t.Error("the estimator version must not be blank")
	}
}

// TestConservativeEstimatorCounts: the bytes/runes calibration —
// conservative in both directions (latin over-counts the ~4-chars/
// token reality; multibyte scripts carry the per-rune floor the byte
// calibration alone misses), and empty is zero.
func TestConservativeEstimatorCounts(t *testing.T) {
	est := ConservativeTokenEstimator{}

	if got := est.CountTokens(""); got != 0 {
		t.Errorf("empty = %d, want 0", got)
	}

	// Latin: ceil(bytes/3) — "hello world" is 11 bytes → 4 tokens,
	// over the ~3 a 4-chars/token tokenizer would say (conservative).
	if got := est.CountTokens("hello world"); got != 4 {
		t.Errorf("latin = %d, want 4 (conservative ceil(11/3))", got)
	}

	// Multibyte floor: one CJK rune is 3 bytes; the byte calibration
	// alone would say 1 token per char — the floor adds one, so 4 CJK
	// runes (12 bytes) count ≥ their rune count (conservative for the
	// 1–2-tokens-per-char scripts).
	cjk := "你好世界"
	got := est.CountTokens(cjk)
	if got < 4 {
		t.Errorf("cjk = %d, want ≥ 4 (the per-rune floor)", got)
	}
	if want := 4*int(estimatorMultibyteRuneTokens) + len(cjk)/int(estimatorBytesPerToken); got < want {
		t.Errorf("cjk = %d, want ≥ %d (bytes + rune floor)", got, want)
	}

	// The estimate is NEVER below the rune count for multibyte-heavy
	// text (a tokenizer never needs fewer tokens than characters for
	// these scripts... and the floor keeps the budget honest).
	emoji := "🎉🎉" // 2 runes, 8 bytes
	if got := est.CountTokens(emoji); got < 2 {
		t.Errorf("emoji = %d, want ≥ 2", got)
	}
}

// ---------- the budget config ----------

// TestContextBudgetConfigDefaults: the defaults are the ADR 0032 D3
// shape — the 0.70/0.50 waterlines, a bounded output reservation, a
// safety margin and a deployment maximum below the engine's claim —
// and they validate.
func TestContextBudgetConfigDefaults(t *testing.T) {
	cfg := DefaultContextBudgetConfig()
	if cfg.ContextMaxTokens != 300_000 {
		t.Errorf("context max = %d, want the project default 300000", cfg.ContextMaxTokens)
	}
	if cfg.CompactionTriggerRatio != 0.70 || cfg.CompactionTargetRatio != 0.50 {
		t.Errorf("ratios = %v/%v, want 0.70/0.50", cfg.CompactionTriggerRatio, cfg.CompactionTargetRatio)
	}
	if cfg.ContextMaxTokens <= 0 || cfg.OutputReserveTokens <= 0 || cfg.SafetyMarginTokens <= 0 {
		t.Errorf("defaults = %+v, want positive bounds", cfg)
	}
	if !cfg.CompactionEnabled {
		t.Error("compaction defaults enabled (the D4 mechanism is the design)")
	}
	if err := cfg.Validate(); err != nil {
		t.Fatalf("defaults must validate: %v", err)
	}
}

func TestPromptBudgetDefaultCapacityAndWaterlines(t *testing.T) {
	c, err := NewPromptBudgetCalculator(DefaultContextBudgetConfig(), nil)
	if err != nil {
		t.Fatal(err)
	}
	got := c.Budget(1_000_000, PromptBudgetInput{System: "system"})
	if got.EffectiveCapacityTokens != 300_000 {
		t.Errorf("effective capacity = %d, want deployment default 300000", got.EffectiveCapacityTokens)
	}
	if got.PromptAllowanceTokens != 298_688 {
		t.Errorf("prompt allowance = %d, want 298688 (capacity - reserve - margin)", got.PromptAllowanceTokens)
	}
	if got.TriggerWaterlineTokens != 209_641 || got.TargetWaterlineTokens != 149_744 {
		t.Errorf("waterlines = %d/%d, want 209641/149744", got.TriggerWaterlineTokens, got.TargetWaterlineTokens)
	}
}

// TestContextBudgetConfigValidation: the fail-closed validation —
// 0 < target < trigger < 1, positive capacity, non-negative reserve/
// margin, and the reserve+margin leaving room inside the maximum.
func TestContextBudgetConfigValidation(t *testing.T) {
	bad := []struct {
		name string
		mut  func(*ContextBudgetConfig)
	}{
		{"zero capacity", func(c *ContextBudgetConfig) { c.ContextMaxTokens = 0 }},
		{"negative capacity", func(c *ContextBudgetConfig) { c.ContextMaxTokens = -1 }},
		{"negative reserve", func(c *ContextBudgetConfig) { c.OutputReserveTokens = -1 }},
		{"negative margin", func(c *ContextBudgetConfig) { c.SafetyMarginTokens = -1 }},
		{"reserve swallows the capacity", func(c *ContextBudgetConfig) {
			c.ContextMaxTokens = 100
			c.OutputReserveTokens = 80
			c.SafetyMarginTokens = 40
		}},
		{"target ≥ trigger", func(c *ContextBudgetConfig) { c.CompactionTargetRatio = 0.70 }},
		{"trigger ≥ 1", func(c *ContextBudgetConfig) {
			c.CompactionTriggerRatio = 1.0
			c.CompactionTargetRatio = 0.5
		}},
		{"zero target", func(c *ContextBudgetConfig) { c.CompactionTargetRatio = 0 }},
		{"negative trigger", func(c *ContextBudgetConfig) { c.CompactionTriggerRatio = -0.1 }},
	}
	for _, tc := range bad {
		cfg := DefaultContextBudgetConfig()
		tc.mut(&cfg)
		if err := cfg.Validate(); !errors.Is(err, ErrValidation) {
			t.Errorf("%s: err = %v, want ErrValidation", tc.name, err)
		}
		if _, err := NewPromptBudgetCalculator(cfg, nil); err == nil {
			t.Errorf("%s: the calculator accepted an invalid config", tc.name)
		}
	}
}

// TestContextBudgetConfigFromEnv: the env parser — defaults when unset,
// every key honored, malformed values and invalid combinations refused
// (fail closed, the ConfigFromEnv posture).
func TestContextBudgetConfigFromEnv(t *testing.T) {
	t.Run("empty env = defaults", func(t *testing.T) {
		cfg, err := ContextBudgetConfigFromEnv(func(string) (string, bool) { return "", false })
		if err != nil {
			t.Fatal(err)
		}
		if cfg != DefaultContextBudgetConfig() {
			t.Errorf("cfg = %+v, want the defaults", cfg)
		}
	})

	t.Run("env overrides", func(t *testing.T) {
		env := map[string]string{
			"AI_HARNESS_CONTEXT_MAX_TOKENS":       "64000",
			"AI_HARNESS_OUTPUT_RESERVE_TOKENS":    "1200",
			"AI_HARNESS_SAFETY_MARGIN_TOKENS":     "256",
			"AI_HARNESS_COMPACTION_TRIGGER_RATIO": "0.8",
			"AI_HARNESS_COMPACTION_TARGET_RATIO":  "0.4",
			"AI_HARNESS_COMPACTION_ENABLED":       "false",
		}
		cfg, err := ContextBudgetConfigFromEnv(func(k string) (string, bool) {
			v, ok := env[k]
			return v, ok
		})
		if err != nil {
			t.Fatal(err)
		}
		if cfg.ContextMaxTokens != 64000 || cfg.OutputReserveTokens != 1200 || cfg.SafetyMarginTokens != 256 {
			t.Errorf("cfg = %+v", cfg)
		}
		if cfg.CompactionTriggerRatio != 0.8 || cfg.CompactionTargetRatio != 0.4 {
			t.Errorf("ratios = %v/%v", cfg.CompactionTriggerRatio, cfg.CompactionTargetRatio)
		}
		if cfg.CompactionEnabled {
			t.Error("compaction must be disabled by the env")
		}
	})

	t.Run("malformed values fail closed", func(t *testing.T) {
		for key, bad := range map[string]string{
			"AI_HARNESS_CONTEXT_MAX_TOKENS":       "many",
			"AI_HARNESS_OUTPUT_RESERVE_TOKENS":    "1.5",
			"AI_HARNESS_SAFETY_MARGIN_TOKENS":     "-3",
			"AI_HARNESS_COMPACTION_TRIGGER_RATIO": "waterline",
			"AI_HARNESS_COMPACTION_ENABLED":       "maybe",
		} {
			lookup := func(k string) (string, bool) {
				if k == key {
					return bad, true
				}
				return "", false
			}
			if _, err := ContextBudgetConfigFromEnv(lookup); err == nil {
				t.Errorf("%s=%q: err = nil, want a failure", key, bad)
			}
		}
		// The ratio pair validated together: target ≥ trigger refuses.
		env := map[string]string{
			"AI_HARNESS_COMPACTION_TRIGGER_RATIO": "0.5",
			"AI_HARNESS_COMPACTION_TARGET_RATIO":  "0.5",
		}
		if _, err := ContextBudgetConfigFromEnv(func(k string) (string, bool) {
			v, ok := env[k]
			return v, ok
		}); !errors.Is(err, ErrValidation) {
			t.Errorf("target ≥ trigger: err = %v, want ErrValidation", err)
		}
	})
}

// ---------- the budget verdict ----------

func testBudgetCalculator(t *testing.T) *PromptBudgetCalculator {
	t.Helper()
	c, err := NewPromptBudgetCalculator(DefaultContextBudgetConfig(), nil)
	if err != nil {
		t.Fatalf("calculator: %v", err)
	}
	return c
}

// TestPromptBudgetIncludesEveryComponent: every component counts —
// system, safety, skills, personal context, tool schemas, summary,
// transcript AND framing — through the exact serialized wire shape;
// the total is the sum of the prompt components (the reservation is
// headroom, marked as an estimate).
func TestPromptBudgetIncludesEveryComponent(t *testing.T) {
	c := testBudgetCalculator(t)
	in := PromptBudgetInput{
		System:          "You are the Recuerdos harness. Answer honestly.",
		Safety:          "Safety rules: flag contested health claims.",
		Skills:          "Skills: weekly summaries, plans, evidence checks.",
		PersonalContext: "Personal context: the owner trains 3x weekly.",
		Tools: []ToolDescriptor{{
			Name:        "weekly_summary",
			Description: "Summarize weekly training frequency.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"limit":{"type":"integer"}}}`),
		}},
		Summary: "Summary: last week the owner completed two sessions.",
		Messages: []ToolLoopMessage{
			{Role: ToolLoopRoleUser, Content: "how was my week?"},
			{Role: ToolLoopRoleAssistant, Content: "Two sessions."},
			{Role: ToolLoopRoleTool, ToolCallID: "call_1", Name: "weekly_summary", Content: `{"data":[]}`},
		},
	}
	res := c.Budget(1_000_000, in)

	b := res.Breakdown
	if b.System <= 0 || b.Safety <= 0 || b.Skills <= 0 || b.PersonalContext <= 0 {
		t.Errorf("text components = %+v, want all > 0", b)
	}
	if b.Tools <= 0 {
		t.Errorf("tools = %d, want > 0 (the schemas ride)", b.Tools)
	}
	if b.Summary <= 0 {
		t.Errorf("summary = %d, want > 0", b.Summary)
	}
	if b.Transcript <= 0 {
		t.Errorf("transcript = %d, want > 0", b.Transcript)
	}
	if b.Framing <= 0 {
		t.Errorf("framing = %d, want > 0 (envelope + template overhead)", b.Framing)
	}
	if b.OutputReservation != c.Config().OutputReserveTokens {
		t.Errorf("reservation = %d, want the config's %d", b.OutputReservation, c.Config().OutputReserveTokens)
	}
	if !res.OutputReservationEstimated {
		t.Error("the output reservation must be marked as an estimate (D3)")
	}

	wantTotal := b.System + b.Safety + b.Skills + b.PersonalContext + b.Tools +
		b.Summary + b.Transcript + b.Framing
	if res.TotalTokens != wantTotal {
		t.Errorf("total = %d, want %d (the prompt components' sum)", res.TotalTokens, wantTotal)
	}

	// The tool schema's text actually counts: a richer schema costs
	// more (the exact wire shape, not a placeholder).
	rich := in
	rich.Tools = []ToolDescriptor{{
		Name:        "weekly_summary",
		Description: "Summarize weekly training frequency.",
		InputSchema: json.RawMessage(`{"type":"object","properties":{"limit":{"type":"integer"},"owner":{"type":"string"},"zone":{"type":"string"}},"required":["limit"]}`),
	}}
	richer := c.Budget(1_000_000, rich)
	if richer.Breakdown.Tools <= b.Tools {
		t.Errorf("richer schema = %d tokens, want > %d", richer.Breakdown.Tools, b.Tools)
	}
}

// TestPromptBudgetSerializationOverhead: the framing component carries
// the message envelope + escaping + template overhead — more messages
// and escaped content cost more framing, and the estimate is never
// below the content alone (conservative).
func TestPromptBudgetSerializationOverhead(t *testing.T) {
	c := testBudgetCalculator(t)

	one := c.Budget(1_000_000, PromptBudgetInput{Messages: []ToolLoopMessage{
		{Role: ToolLoopRoleUser, Content: "hello"},
	}})
	two := c.Budget(1_000_000, PromptBudgetInput{Messages: []ToolLoopMessage{
		{Role: ToolLoopRoleUser, Content: "hello"},
		{Role: ToolLoopRoleUser, Content: "again"},
	}})
	if two.Breakdown.Framing <= one.Breakdown.Framing {
		t.Errorf("framing did not grow with messages: %d vs %d", two.Breakdown.Framing, one.Breakdown.Framing)
	}
	if two.Breakdown.Framing < 2*budgetFramingPerMessageTokens {
		t.Errorf("framing = %d, want ≥ %d (the per-message template overhead)",
			two.Breakdown.Framing, 2*budgetFramingPerMessageTokens)
	}

	// Escaped content serializes larger than its raw text: the framing
	// carries the escaping overhead beyond the content count.
	escaped := c.Budget(1_000_000, PromptBudgetInput{Messages: []ToolLoopMessage{
		{Role: ToolLoopRoleUser, Content: `say "hello" and \n more`},
	}})
	if escaped.Breakdown.Framing <= one.Breakdown.Framing {
		t.Errorf("escaped framing = %d, want > %d (the plain message's)", escaped.Breakdown.Framing, one.Breakdown.Framing)
	}

	// The total is never below the bare content estimate (conservative):
	// content + envelope + escaping + template ≥ content.
	if escaped.TotalTokens < c.est.CountTokens(`say "hello" and \n more`) {
		t.Errorf("total = %d, below the bare content count", escaped.TotalTokens)
	}
}

// TestPromptBudgetDeploymentCapOverridesProvider: the effective
// capacity is min(negotiated provider max, deployment maximum) — the
// deployment cap wins when lower; the provider's capacity wins when
// lower; an unnegotiated provider (≤ 0) leaves the deployment maximum
// standing alone (still enforced — D3).
func TestPromptBudgetDeploymentCapOverridesProvider(t *testing.T) {
	c := testBudgetCalculator(t)
	depMax := c.Config().ContextMaxTokens

	res := c.Budget(1_000_000, PromptBudgetInput{System: "s"})
	if res.EffectiveCapacityTokens != depMax {
		t.Errorf("effective = %d, want the deployment maximum %d (the provider's larger claim does not win)",
			res.EffectiveCapacityTokens, depMax)
	}

	small := ContextBudgetConfig{}
	small.ContextMaxTokens = 50_000
	small.OutputReserveTokens = 100
	small.SafetyMarginTokens = 50
	small.CompactionTriggerRatio = 0.70
	small.CompactionTargetRatio = 0.50
	smallC, err := NewPromptBudgetCalculator(small, nil)
	if err != nil {
		t.Fatal(err)
	}
	res = smallC.Budget(1_000_000, PromptBudgetInput{System: "s"})
	if res.EffectiveCapacityTokens != 50_000 {
		t.Errorf("effective = %d, want the smaller deployment maximum 50000", res.EffectiveCapacityTokens)
	}

	// A provider BELOW the deployment cap: the provider wins (min).
	res = c.Budget(10_000, PromptBudgetInput{System: "s"})
	if res.EffectiveCapacityTokens != 10_000 {
		t.Errorf("effective = %d, want the provider's smaller capacity 10000", res.EffectiveCapacityTokens)
	}

	// No negotiated provider capacity: the deployment maximum alone.
	res = c.Budget(0, PromptBudgetInput{System: "s"})
	if res.EffectiveCapacityTokens != depMax {
		t.Errorf("effective = %d, want the deployment maximum %d (still enforced)", res.EffectiveCapacityTokens, depMax)
	}
}

// TestPromptBudgetFitsAndWaterlines: the verdict arithmetic — fits is
// total ≤ capacity − margin − reservation; the waterlines are the
// post-margin fractions; ShouldCompact applies the trigger AND the
// enable flag; the per-call reservation override rides.
func TestPromptBudgetFitsAndWaterlines(t *testing.T) {
	c := testBudgetCalculator(t)
	cfg := c.Config()

	// The waterlines: fractions of (capacity − margin).
	capAfterMargin := cfg.ContextMaxTokens - cfg.SafetyMarginTokens
	res := c.Budget(1<<30, PromptBudgetInput{System: strings.Repeat("x", 100)})
	if want := int(float64(capAfterMargin) * cfg.CompactionTriggerRatio); res.TriggerWaterlineTokens != want {
		t.Errorf("trigger = %d, want %d", res.TriggerWaterlineTokens, want)
	}
	if want := int(float64(capAfterMargin) * cfg.CompactionTargetRatio); res.TargetWaterlineTokens != want {
		t.Errorf("target = %d, want %d", res.TargetWaterlineTokens, want)
	}
	if want := capAfterMargin - cfg.OutputReserveTokens; res.PromptAllowanceTokens != want {
		t.Errorf("allowance = %d, want %d", res.PromptAllowanceTokens, want)
	}

	// A prompt that fits: Fits true, no compaction demand.
	small := c.Budget(1<<30, PromptBudgetInput{System: "hi"})
	if !small.Fits {
		t.Errorf("small prompt: fits = false, want true (%d > %d)", small.TotalTokens, small.PromptAllowanceTokens)
	}
	if small.ShouldCompact {
		t.Error("small prompt demands compaction")
	}

	// A prompt at/over the trigger: the compaction demand fires (the
	// gate applies even while the prompt still fits — D4's laziness).
	huge := strings.Repeat("word ", 200_000)
	over := c.Budget(1<<30, PromptBudgetInput{System: huge})
	if over.TotalTokens < over.TriggerWaterlineTokens {
		t.Fatalf("test setup: total %d below trigger %d", over.TotalTokens, over.TriggerWaterlineTokens)
	}
	if !over.ShouldCompact {
		t.Errorf("over-trigger prompt: ShouldCompact = false, want true")
	}

	// An oversized prompt fails honestly (Fits false) before inference.
	oversized := c.Budget(1<<30, PromptBudgetInput{
		System: strings.Repeat("word ", over.TotalTokens+1),
	})
	if oversized.Fits {
		t.Errorf("oversized prompt: fits = true, want false")
	}

	// Compaction disabled: the waterline crossing stops demanding.
	off := DefaultContextBudgetConfig()
	off.CompactionEnabled = false
	offC, err := NewPromptBudgetCalculator(off, nil)
	if err != nil {
		t.Fatal(err)
	}
	if offRes := offC.Budget(1<<30, PromptBudgetInput{System: huge}); offRes.ShouldCompact {
		t.Error("disabled compaction still demands compaction")
	}

	// The per-call reservation override: a compaction call reserving
	// differently shrinks the allowance by its own reservation.
	ov := c.Budget(1<<30, PromptBudgetInput{System: "hi", OutputReservation: 5000})
	if ov.OutputReservationTokens != 5000 {
		t.Errorf("reservation = %d, want the override 5000", ov.OutputReservationTokens)
	}
	if ov.Breakdown.OutputReservation != 5000 {
		t.Errorf("breakdown reservation = %d, want 5000", ov.Breakdown.OutputReservation)
	}
	if want := capAfterMargin - 5000; ov.PromptAllowanceTokens != want {
		t.Errorf("allowance = %d, want %d", ov.PromptAllowanceTokens, want)
	}
}

// TestPromptBudgetEmptyComponentsCostNothing: the empty components are
// no wire messages (an empty system prompt is not a system message) —
// their breakdown entries stay zero.
func TestPromptBudgetEmptyComponentsCostNothing(t *testing.T) {
	c := testBudgetCalculator(t)
	res := c.Budget(1<<30, PromptBudgetInput{})
	b := res.Breakdown
	if b.System != 0 || b.Safety != 0 || b.Skills != 0 || b.PersonalContext != 0 ||
		b.Tools != 0 || b.Summary != 0 || b.Transcript != 0 || b.Framing != 0 {
		t.Errorf("empty input breakdown = %+v, want all zero", b)
	}
	if res.TotalTokens != 0 {
		t.Errorf("empty total = %d, want 0", res.TotalTokens)
	}
	if !res.Fits {
		t.Error("the empty prompt always fits")
	}
	if res.ShouldCompact {
		t.Error("the empty prompt demands no compaction")
	}
}

// TestPromptBudgetEstimatorSeam: a provider tokenizer replaces the
// conservative estimator behind the seam — the calculator uses the
// injected estimator's counts and version (the accounting row's
// estimator_version follows it).
func TestPromptBudgetEstimatorSeam(t *testing.T) {
	fake := &fakeTokenizer{version: "provider-tokenizer-v9"}
	c, err := NewPromptBudgetCalculator(DefaultContextBudgetConfig(), fake)
	if err != nil {
		t.Fatal(err)
	}
	if c.EstimatorVersion() != "provider-tokenizer-v9" {
		t.Errorf("estimator version = %q", c.EstimatorVersion())
	}
	res := c.Budget(1<<30, PromptBudgetInput{System: "hello world"})
	// The fake counts bytes: the system component must be the fake's
	// count of the serialized message, not the conservative one.
	if res.Breakdown.System == 0 {
		t.Error("the injected estimator did not count")
	}
	if fake.calls == 0 {
		t.Error("the injected estimator was never called")
	}
}

// fakeTokenizer is the seam's other implementation: a provider tokenizer
// stand-in (counts bytes — exact for its own calibration).
type fakeTokenizer struct {
	version string
	calls   int
}

func (f *fakeTokenizer) Version() string { return f.version }

func (f *fakeTokenizer) CountTokens(s string) int {
	f.calls++
	return len(s)
}
