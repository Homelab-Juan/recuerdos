package ai

import "testing"

func TestConsentGateLocalClassesAllow(t *testing.T) {
	scopes := []ScopeLabel{ScopeTrainingSummary, ScopeTrainingDetail}
	for _, class := range []ProviderClass{ClassHomelabLLM, ClassDeterministic} {
		d := ConsentGate{}.Evaluate(class, scopes)
		if !d.Allowed {
			t.Errorf("%s: decision = %+v, want allowed", class, d)
		}
		if d.Reason != "" || len(d.UnconsentedScopes) != 0 {
			t.Errorf("%s: local classes carry no egress consent baggage: %+v", class, d)
		}
	}
}

func TestConsentGateExternalFailClosed(t *testing.T) {
	scopes := []ScopeLabel{ScopeTrainingSummary}
	d := ConsentGate{}.Evaluate(ClassExternal, scopes)
	if d.Allowed {
		t.Fatalf("external provider must be fail-closed until U-20 + consent: %+v", d)
	}
	if d.Reason != "external_provider_unconfigured" {
		t.Errorf("reason = %q", d.Reason)
	}
	if len(d.UnconsentedScopes) != 1 || d.UnconsentedScopes[0] != ScopeTrainingSummary {
		t.Errorf("unconsented scopes = %v", d.UnconsentedScopes)
	}
}

func TestConsentGateUnknownClass(t *testing.T) {
	d := ConsentGate{}.Evaluate(ProviderClass("something-else"), nil)
	if d.Allowed || d.Reason != "unknown_provider_class" {
		t.Fatalf("decision = %+v", d)
	}
}

func TestConsentGateExternalHealthScopes(t *testing.T) {
	// The health bundle scopes (Slice 3) are unconsented for external
	// egress like everything else; H3-profile rides along under H1/H2
	// by default (U-53) — the gate refuses the whole set until U-20
	// closes with operator config + per-scope consent.
	scopes := []ScopeLabel{ScopeHealthTrend, ScopeHealthDetail, ScopeHealthProfile}
	d := ConsentGate{}.Evaluate(ClassExternal, scopes)
	if d.Allowed {
		t.Fatalf("external must be fail-closed: %+v", d)
	}
	if d.Reason != "external_provider_unconfigured" {
		t.Errorf("reason = %q", d.Reason)
	}
	if len(d.UnconsentedScopes) != 3 {
		t.Errorf("unconsented = %v, want all three health scopes", d.UnconsentedScopes)
	}
	// Local classes carry the same scopes with no egress baggage.
	d = ConsentGate{}.Evaluate(ClassHomelabLLM, scopes)
	if !d.Allowed || len(d.UnconsentedScopes) != 0 {
		t.Errorf("homelab decision = %+v", d)
	}
}
