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
