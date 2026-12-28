package ai

import "testing"

func TestConfigFromEnvDefaults(t *testing.T) {
	cfg, err := ConfigFromEnv(func(string) (string, bool) { return "", false })
	if err != nil {
		t.Fatalf("defaults: %v", err)
	}
	if !cfg.Enabled {
		t.Error("AI_ENABLED should default to true")
	}
	if cfg.Timeout != defaultProviderTimeout {
		t.Errorf("timeout default = %v, want %v", cfg.Timeout, defaultProviderTimeout)
	}
	if cfg.BaseURL != "" || cfg.Model != "" || cfg.APIKey != "" {
		t.Errorf("provider fields should default empty: %+v", cfg)
	}
}

func TestConfigFromEnvOverrides(t *testing.T) {
	env := map[string]string{
		"AI_ENABLED":           "0",
		"AI_PROVIDER_BASE_URL": "http://127.0.0.1:8083",
		"AI_PROVIDER_MODEL":    "some-model",
		"AI_PROVIDER_API_KEY":  "secret",
		"AI_PROVIDER_TIMEOUT":  "30s",
	}
	lookup := func(k string) (string, bool) { v, ok := env[k]; return v, ok }
	cfg, err := ConfigFromEnv(lookup)
	if err != nil {
		t.Fatalf("overrides: %v", err)
	}
	if cfg.Enabled {
		t.Error("AI_ENABLED=0 should disable")
	}
	if cfg.BaseURL != "http://127.0.0.1:8083" || cfg.Model != "some-model" || cfg.APIKey != "secret" {
		t.Errorf("provider config = %+v", cfg)
	}
	if cfg.Timeout.String() != "30s" {
		t.Errorf("timeout = %v", cfg.Timeout)
	}
}

func TestConfigFromEnvInvalid(t *testing.T) {
	cases := []struct{ name, key, val string }{
		{"bad bool", "AI_ENABLED", "maybe"},
		{"bad duration", "AI_PROVIDER_TIMEOUT", "abc"},
		{"zero duration", "AI_PROVIDER_TIMEOUT", "0s"},
		{"bad url", "AI_PROVIDER_BASE_URL", "not a url"},
		{"url without host", "AI_PROVIDER_BASE_URL", "http://"},
	}
	for _, c := range cases {
		_, err := ConfigFromEnv(func(k string) (string, bool) {
			if k == c.key {
				return c.val, true
			}
			return "", false
		})
		if err == nil {
			t.Errorf("%s: expected error for %s=%q", c.name, c.key, c.val)
		}
	}
}
