package ai

// ScopeLabel names a data scope per AI_PERSONAL_TRAINER_ARCHITECTURE §5.1.
// Training scopes ship in Slice 2b; health (H*) and finance (F*) scopes
// arrive with Slices 3/4.
type ScopeLabel string

const (
	ScopeTrainingSummary ScopeLabel = "T-summary"
	ScopeTrainingDetail  ScopeLabel = "T-detail"
	ScopeHealthTrend     ScopeLabel = "H1-trend"
	ScopeHealthDetail    ScopeLabel = "H2-detail"
	// ScopeHealthProfile (H3: profile-snapshot fields + raw impedance
	// inputs) is excluded from external egress by default even under
	// H1/H2 (U-53); local classes carry it with no extra consent.
	ScopeHealthProfile ScopeLabel = "H3-profile"
)

// ProviderClass identifies where inference runs (AI_ARCHITECTURE §2).
type ProviderClass string

const (
	ClassHomelabLLM    ProviderClass = "homelab-llm"
	ClassDeterministic ProviderClass = "deterministic"
	ClassExternal      ProviderClass = "external"
)

// ConsentDecision is the gate's verdict — payload-free, safe for logs.
type ConsentDecision struct {
	Allowed           bool
	Reason            string
	UnconsentedScopes []ScopeLabel
}

// ConsentGate decides whether a provider class may receive an intent's
// scopes (AI_ARCHITECTURE §4, ADR 0019 D1/D2). Local classes need no
// egress consent but still inherit the scope rules; external providers
// are fail-closed until U-20 closes with operator configuration and
// per-provider × per-scope consent (default off, revocable).
type ConsentGate struct{}

// Evaluate returns the verdict for one provider class + scope set.
func (ConsentGate) Evaluate(class ProviderClass, scopes []ScopeLabel) ConsentDecision {
	switch class {
	case ClassHomelabLLM, ClassDeterministic:
		// LAN-only inference: no egress consent required; the scope
		// labels are recorded for citations and the payload-free audit.
		return ConsentDecision{Allowed: true}
	case ClassExternal:
		return ConsentDecision{
			Allowed:           false,
			Reason:            "external_provider_unconfigured",
			UnconsentedScopes: scopes,
		}
	default:
		return ConsentDecision{
			Allowed:           false,
			Reason:            "unknown_provider_class",
			UnconsentedScopes: scopes,
		}
	}
}
