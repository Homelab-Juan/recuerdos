// context_budget.go — the complete prompt budget (ADR 0032 D3/D4):
// the budget calculator judges ONE assembled provider-visible prompt —
// system, safety, skills, Personal Context, tool schemas, summary,
// transcript, message framing — against the effective capacity
// min(negotiated provider max, deployment maximum), with the output
// reservation, safety margin and the trigger/target waterlines
// CONFIGURABLE (the 0.70/0.50 defaults are validated defaults, never
// architectural constants). The deployment maximum is enforced: the
// provider's capacity alone is not sufficient (D3).
//
// The token estimator is a versioned conservative bytes/runes
// calibration with no tokenizer dependency: the provider exposes no
// guaranteed pre-call tokenizer API, so the estimate errs HIGH (a
// budget that under-counts sends the engine over capacity). A provider
// tokenizer that becomes available replaces it behind the
// TokenEstimator seam; the version distinguishes the two in every
// accounting row (D3).
package ai

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"
)

// ---------- configuration ----------

// Defaults (validated at construction; every one of them is env-
// overridable — ContextBudgetConfigFromEnv).
const (
	// defaultContextMaxTokens is the DEPLOYMENT context maximum: the
	// single-instance server's enforced ceiling. It remains an operator
	// budget rather than blindly inheriting the provider's advertised
	// maximum: KV cache and slot residency still bound what is practical.
	defaultContextMaxTokens = 300_000
	// defaultContextOutputReserve is the output reservation default:
	// the ask path's bounded output bound (answerMaxTokens) — one
	// round's answer, reserved up front (D3: an explicit reservation,
	// clearly marked as an estimate).
	defaultContextOutputReserve = answerMaxTokens
	// defaultContextSafetyMargin is the headroom the safety margin
	// keeps below the effective capacity: the estimator's residual
	// error + engine-side template overhead the calibration cannot
	// see.
	defaultContextSafetyMargin = 512
	// The waterline defaults (D3: "the 70% trigger and 50% target are
	// adjustable defaults, not architectural constants").
	defaultCompactionTriggerRatio = 0.70
	defaultCompactionTargetRatio  = 0.50
)

// ContextBudgetConfig is the ADR 0032 D3/D4 context-budget surface.
// The runtime config wiring owns assembling it into ai.Config; the
// parser here is standalone (fail-closed) so the budget plane tests
// and the orchestrator share one validation.
type ContextBudgetConfig struct {
	// ContextMaxTokens is the DEPLOYMENT context maximum (the enforced
	// ceiling; effective capacity = min(negotiated provider max, this)).
	ContextMaxTokens int
	// OutputReserveTokens is the output reservation every prompt
	// carries: the tokens the round's answer may spend, reserved up
	// front (an estimate — no pre-call tokenizer exists for the output).
	OutputReserveTokens int
	// SafetyMarginTokens is the headroom kept below the effective
	// capacity (conservatism the estimator cannot guarantee).
	SafetyMarginTokens int
	// CompactionTriggerRatio is the waterline (fraction of the
	// post-margin capacity) at which lazy compaction triggers (D4).
	CompactionTriggerRatio float64
	// CompactionTargetRatio is the waterline the compaction drives the
	// prompt toward (must be below the trigger).
	CompactionTargetRatio float64
	// CompactionEnabled gates lazy compaction (D4). The budget verdict
	// still reports the waterlines; ShouldCompact applies this gate.
	CompactionEnabled bool
}

// DefaultContextBudgetConfig returns the production defaults (the
// environment applied by the caller's parser — mirrors DefaultConfig's
// posture).
func DefaultContextBudgetConfig() ContextBudgetConfig {
	return ContextBudgetConfig{
		ContextMaxTokens:       defaultContextMaxTokens,
		OutputReserveTokens:    defaultContextOutputReserve,
		SafetyMarginTokens:     defaultContextSafetyMargin,
		CompactionTriggerRatio: defaultCompactionTriggerRatio,
		CompactionTargetRatio:  defaultCompactionTargetRatio,
		CompactionEnabled:      true,
	}
}

// Validate is the fail-closed validation (D3): positive deployment
// maximum, non-negative reserve/margin, the reserve+margin leaving room
// inside the maximum, and 0 < target < trigger < 1.
func (c ContextBudgetConfig) Validate() error {
	if c.ContextMaxTokens <= 0 {
		return fmt.Errorf("%w: context max tokens must be positive", ErrValidation)
	}
	if c.OutputReserveTokens < 0 {
		return fmt.Errorf("%w: output reserve tokens must not be negative", ErrValidation)
	}
	if c.SafetyMarginTokens < 0 {
		return fmt.Errorf("%w: safety margin tokens must not be negative", ErrValidation)
	}
	if c.OutputReserveTokens+c.SafetyMarginTokens >= c.ContextMaxTokens {
		return fmt.Errorf("%w: output reserve + safety margin must leave room inside the context maximum", ErrValidation)
	}
	if !(c.CompactionTargetRatio > 0 &&
		c.CompactionTargetRatio < c.CompactionTriggerRatio &&
		c.CompactionTriggerRatio < 1) {
		return fmt.Errorf("%w: compaction ratios must satisfy 0 < target < trigger < 1", ErrValidation)
	}
	return nil
}

// ContextBudgetConfigFromEnv parses and validates the AI_HARNESS_*
// budget surface via lookup (the ConfigFromEnv shape): malformed values
// fail closed — startup is refused rather than silently half-configured.
//
//	AI_HARNESS_CONTEXT_MAX_TOKENS       (int, > 0)
//	AI_HARNESS_OUTPUT_RESERVE_TOKENS    (int, ≥ 0)
//	AI_HARNESS_SAFETY_MARGIN_TOKENS     (int, ≥ 0)
//	AI_HARNESS_COMPACTION_TRIGGER_RATIO (float, 0 < … < 1)
//	AI_HARNESS_COMPACTION_TARGET_RATIO  (float, 0 < … < trigger)
//	AI_HARNESS_COMPACTION_ENABLED       (bool)
func ContextBudgetConfigFromEnv(lookup func(string) (string, bool)) (ContextBudgetConfig, error) {
	cfg := DefaultContextBudgetConfig()
	get := func(name string) string {
		v, _ := lookup(name)
		return strings.TrimSpace(v)
	}
	if v := get("AI_HARNESS_CONTEXT_MAX_TOKENS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil {
			return cfg, fmt.Errorf("AI_HARNESS_CONTEXT_MAX_TOKENS must be an integer: %w", err)
		}
		cfg.ContextMaxTokens = n
	}
	if v := get("AI_HARNESS_OUTPUT_RESERVE_TOKENS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil {
			return cfg, fmt.Errorf("AI_HARNESS_OUTPUT_RESERVE_TOKENS must be an integer: %w", err)
		}
		cfg.OutputReserveTokens = n
	}
	if v := get("AI_HARNESS_SAFETY_MARGIN_TOKENS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil {
			return cfg, fmt.Errorf("AI_HARNESS_SAFETY_MARGIN_TOKENS must be an integer: %w", err)
		}
		cfg.SafetyMarginTokens = n
	}
	if v := get("AI_HARNESS_COMPACTION_TRIGGER_RATIO"); v != "" {
		f, err := strconv.ParseFloat(v, 64)
		if err != nil {
			return cfg, fmt.Errorf("AI_HARNESS_COMPACTION_TRIGGER_RATIO must be a number: %w", err)
		}
		cfg.CompactionTriggerRatio = f
	}
	if v := get("AI_HARNESS_COMPACTION_TARGET_RATIO"); v != "" {
		f, err := strconv.ParseFloat(v, 64)
		if err != nil {
			return cfg, fmt.Errorf("AI_HARNESS_COMPACTION_TARGET_RATIO must be a number: %w", err)
		}
		cfg.CompactionTargetRatio = f
	}
	if v := get("AI_HARNESS_COMPACTION_ENABLED"); v != "" {
		b, err := parseBool("AI_HARNESS_COMPACTION_ENABLED", v)
		if err != nil {
			return cfg, err
		}
		cfg.CompactionEnabled = b
	}
	if err := cfg.Validate(); err != nil {
		return cfg, err
	}
	return cfg, nil
}

// ---------- the estimator ----------

// ContextEstimatorVersion names the conservative calibration. Bump it
// when the constants change: every accounting row stores the version
// with its estimate, so old rows keep their meaning (D3).
const ContextEstimatorVersion = "bytes-runes-v1"

const (
	// estimatorBytesPerToken is the latin calibration: English text
	// tokenizes at ~4 characters per token, so dividing the UTF-8 byte
	// count by 3 OVER-counts on purpose — a budget estimate that
	// under-counts sends the engine over capacity; this one errs high.
	estimatorBytesPerToken = 3.0
	// estimatorMultibyteRuneTokens is the per-rune floor for runes
	// beyond ASCII (CJK, emoji, accented scripts): one CJK character
	// is 3 bytes but commonly 1–2 tokens, so the byte calibration
	// alone would under-count it; every non-ASCII rune adds this many
	// tokens on top.
	estimatorMultibyteRuneTokens = 1.0
)

// TokenEstimator counts tokens in serialized text WITHOUT a tokenizer
// dependency (D3: "the provider has no guaranteed pre-call tokenizer
// API"). Version() names the calibration — stored with every estimate.
// A provider tokenizer that becomes available replaces the
// implementation behind this seam; the version distinguishes the two.
type TokenEstimator interface {
	// Version names the calibration (ContextEstimatorVersion for the
	// conservative estimator).
	Version() string
	// CountTokens returns the conservative token count of s (≥ 0).
	CountTokens(s string) int
}

// ConservativeTokenEstimator is the versioned bytes/runes calibration:
// ceil(bytes/3) plus one token per non-ASCII rune. Conservative in both
// directions (latin: ~33% over a 4-chars/token reality; CJK/emoji: the
// per-rune floor the byte calibration alone misses).
type ConservativeTokenEstimator struct{}

var _ TokenEstimator = ConservativeTokenEstimator{}

func (ConservativeTokenEstimator) Version() string { return ContextEstimatorVersion }

func (ConservativeTokenEstimator) CountTokens(s string) int {
	if s == "" {
		return 0
	}
	nonASCII := 0
	for _, r := range s {
		if r > utf8.RuneSelf {
			nonASCII++
		}
	}
	n := float64(len(s))/estimatorBytesPerToken + float64(nonASCII)*estimatorMultibyteRuneTokens
	return int(math.Ceil(n))
}

// ---------- the budget ----------

// budgetFramingPerMessageTokens is the per-message chat-template
// overhead (role markers, separators) the JSON envelope does not
// capture — a conservative constant counted per wire message on top of
// the envelope+escaping diff (D3: "message framing and JSON/
// serialization overhead").
const budgetFramingPerMessageTokens = 4

// PromptBudgetInput is one assembled provider-visible prompt,
// decomposed into the budget's components (D3). Every text component
// serializes through the exact wire message shape; the tool catalog
// through the exact wire tool shape; the output reservation is an
// explicit count, clearly marked as an estimate. Empty components cost
// nothing (an empty system prompt is no system message on the wire).
type PromptBudgetInput struct {
	System          string
	Safety          string
	Skills          string
	PersonalContext string
	// Tools is the catalog the provider may call this round (the
	// descriptors' InputSchema rides — the exact wire shape).
	Tools []ToolDescriptor
	// Summary is the active compaction checkpoint's summary (D4/D5).
	Summary string
	// Messages is the transcript: the conversation turns (user,
	// assistant, tool) exactly as the provider sees them.
	Messages []ToolLoopMessage
	// OutputReservation overrides the config's reservation for this
	// call (≤ 0 = use the config's OutputReserveTokens). A compaction
	// call, say, reserves differently from an answer round.
	OutputReservation int
}

// PromptBreakdown is the component token breakdown — the accounting
// row's breakdown column (the JSON keys are the migration's contract)
// and the budget verdict's component list.
type PromptBreakdown struct {
	System            int `json:"system"`
	Safety            int `json:"safety"`
	Skills            int `json:"skills"`
	PersonalContext   int `json:"personal_context"`
	Tools             int `json:"tools"`
	Summary           int `json:"summary"`
	Transcript        int `json:"transcript"`
	Framing           int `json:"framing"`
	OutputReservation int `json:"output_reservation"`
}

// PromptBudget is one assembled prompt's budget verdict.
type PromptBudget struct {
	// EffectiveCapacityTokens is min(negotiated provider max, the
	// deployment maximum) — the capacity the estimate is judged against
	// (a non-positive provider max means "not negotiated": the
	// deployment maximum stands alone, still enforced).
	EffectiveCapacityTokens int
	// PromptAllowanceTokens is what the prompt may occupy: capacity −
	// safety margin − output reservation. It may go NEGATIVE when the
	// config leaves no room: nothing fits, honestly.
	PromptAllowanceTokens int
	// TriggerWaterlineTokens/TargetWaterlineTokens are the compaction
	// waterlines: fractions of the POST-MARGIN capacity (the trigger
	// fires before the hard fit fails — D4's lazy compaction).
	TriggerWaterlineTokens int
	TargetWaterlineTokens  int
	// OutputReservationTokens is the reservation this verdict applied
	// (the input's override or the config's).
	OutputReservationTokens int
	// OutputReservationEstimated marks the reservation as an estimate:
	// no pre-call tokenizer exists for the OUTPUT, so it is a
	// conservative count, never a measurement (D3).
	OutputReservationEstimated bool
	// Breakdown is the per-component token verdict; TotalTokens is the
	// prompt's total (the eight prompt components — the reservation is
	// headroom, not prompt).
	Breakdown   PromptBreakdown
	TotalTokens int
	// Fits reports TotalTokens ≤ PromptAllowanceTokens (equivalently
	// total + reservation ≤ capacity − margin): the prompt fails
	// honestly BEFORE inference when false (D3).
	Fits bool
	// ShouldCompact reports the prompt at/over the trigger waterline —
	// the D4 lazy-compaction gate, with the config's enable flag
	// applied (a disabled budget never demands compaction).
	ShouldCompact bool
}

// PromptBudgetCalculator turns the budget config + a TokenEstimator
// into per-prompt verdicts. Construction validates the config
// (fail-closed) and defaults a nil estimator to the conservative one.
type PromptBudgetCalculator struct {
	cfg ContextBudgetConfig
	est TokenEstimator
}

// NewPromptBudgetCalculator builds the calculator. A nil estimator is
// the conservative bytes/runes calibration; an invalid config is
// ErrValidation (the zero-value Config is NOT silently accepted).
func NewPromptBudgetCalculator(cfg ContextBudgetConfig, est TokenEstimator) (*PromptBudgetCalculator, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	if est == nil {
		est = ConservativeTokenEstimator{}
	}
	return &PromptBudgetCalculator{cfg: cfg, est: est}, nil
}

// Config reports the calculator's budget config.
func (c *PromptBudgetCalculator) Config() ContextBudgetConfig { return c.cfg }

// EstimatorVersion reports the estimator's calibration version (the
// accounting row's estimator_version).
func (c *PromptBudgetCalculator) EstimatorVersion() string { return c.est.Version() }

// Budget judges one assembled prompt against the negotiated provider
// capacity. providerMaxTokens ≤ 0 means the provider reported no
// capacity: the deployment maximum stands alone (still enforced — D3:
// "the deployment maximum is enforced; provider capacity alone is not
// sufficient").
func (c *PromptBudgetCalculator) Budget(providerMaxTokens int, in PromptBudgetInput) PromptBudget {
	var res PromptBudget

	// Effective capacity = min(negotiated provider max, deployment max).
	effective := c.cfg.ContextMaxTokens
	if providerMaxTokens > 0 && providerMaxTokens < effective {
		effective = providerMaxTokens
	}
	res.EffectiveCapacityTokens = effective

	// The reservation: the input's override or the config's — always an
	// estimate (the output has no pre-call tokenizer).
	reservation := in.OutputReservation
	if reservation <= 0 {
		reservation = c.cfg.OutputReserveTokens
	}
	res.OutputReservationTokens = reservation
	res.OutputReservationEstimated = true
	res.Breakdown.OutputReservation = reservation

	// The post-margin capacity is what the prompt and the reservation
	// compete for; the waterlines are fractions of it.
	capAfterMargin := effective - c.cfg.SafetyMarginTokens
	if capAfterMargin < 0 {
		capAfterMargin = 0
	}
	res.PromptAllowanceTokens = capAfterMargin - reservation
	res.TriggerWaterlineTokens = int(float64(capAfterMargin) * c.cfg.CompactionTriggerRatio)
	res.TargetWaterlineTokens = int(float64(capAfterMargin) * c.cfg.CompactionTargetRatio)

	// Every component through the exact serialized request shape.
	framing := 0
	component := func(text string) int {
		if strings.TrimSpace(text) == "" {
			return 0
		}
		framing += budgetFramingPerMessageTokens // the wire message's template overhead
		msg := ToolLoopMessage{Role: ToolLoopRoleSystem, Content: text}
		return c.countMessage(msg, &framing)
	}
	res.Breakdown.System = component(in.System)
	res.Breakdown.Safety = component(in.Safety)
	res.Breakdown.Skills = component(in.Skills)
	res.Breakdown.PersonalContext = component(in.PersonalContext)
	res.Breakdown.Summary = component(in.Summary)

	// The transcript: the conversation turns verbatim (the wire shape —
	// ToolLoopMessage marshals exactly as the provider receives it).
	for _, m := range in.Messages {
		framing += budgetFramingPerMessageTokens
		res.Breakdown.Transcript += c.countMessage(m, &framing)
	}

	// The tool catalog: the exact wire tool shape (InputSchema rides as
	// `parameters`, the shim's key).
	if len(in.Tools) > 0 {
		if raw, err := json.Marshal(toolLoopWireTools(in.Tools)); err == nil {
			res.Breakdown.Tools = c.est.CountTokens(string(raw))
		}
	}
	res.Breakdown.Framing = framing

	res.TotalTokens = res.Breakdown.System + res.Breakdown.Safety + res.Breakdown.Skills +
		res.Breakdown.PersonalContext + res.Breakdown.Tools + res.Breakdown.Summary +
		res.Breakdown.Transcript + res.Breakdown.Framing
	res.Fits = res.TotalTokens <= res.PromptAllowanceTokens
	res.ShouldCompact = c.cfg.CompactionEnabled &&
		res.TotalTokens > 0 && res.TotalTokens >= res.TriggerWaterlineTokens
	return res
}

// countMessage counts one wire message through the estimator: the
// content's tokens are the return value; the JSON envelope + escaping
// overhead rides *framing (the message's serialization cost beyond its
// content). A message whose payload is tool calls (empty content) puts
// its whole serialization in framing — the calls ARE the wire payload
// there, and counting them twice would over-count the transcript.
func (c *PromptBudgetCalculator) countMessage(msg ToolLoopMessage, framing *int) int {
	raw, err := json.Marshal(msg)
	if err != nil {
		return 0 // the wire shape cannot fail on these types; honest zero
	}
	content := c.est.CountTokens(msg.Content)
	total := c.est.CountTokens(string(raw))
	if delta := total - content; delta > 0 {
		*framing += delta
	}
	return content
}
