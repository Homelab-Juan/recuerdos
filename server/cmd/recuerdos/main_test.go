package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"recuerdos/internal/identity"
)

func envLookup(m map[string]string) func(string) (string, bool) {
	return func(k string) (string, bool) { v, ok := m[k]; return v, ok }
}

func TestParseConfigProductionFailsClosed(t *testing.T) {
	cases := []struct {
		name string
		env  map[string]string
	}{
		{"poc in production", map[string]string{"POC_DEV_MODE": "1"}},
		{"poc explicit production", map[string]string{"APP_ENV": "production", "POC_DEV_MODE": "1"}},
		{"insecure cookie in production", map[string]string{"COOKIE_SECURE": "0"}},
		{"bad env", map[string]string{"APP_ENV": "staging"}},
		{"bad origin", map[string]string{"APP_ORIGIN": "example.com"}},
		{"bad port", map[string]string{"PORT": "http"}},
		{"bad duration", map[string]string{"SESSION_IDLE_TTL": "14d"}},
		{"bad ai bool", map[string]string{"AI_ENABLED": "maybe"}},
		{"bad ai url", map[string]string{"AI_PROVIDER_BASE_URL": "notaurl"}},
		{"bad ai duration", map[string]string{"AI_PROVIDER_TIMEOUT": "abc"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := parseConfig(envLookup(tc.env)); err == nil {
				t.Fatalf("expected startup refusal for %v", tc.env)
			}
		})
	}
}

func TestParseConfigDefaultsAndDevModes(t *testing.T) {
	cfg, err := parseConfig(envLookup(nil))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Identity.Environment != identity.EnvProduction || !cfg.Identity.CookieSecure {
		t.Fatalf("defaults must be production+Secure: %+v", cfg.Identity)
	}
	if cfg.Identity.SessionIdleTTL.Hours() != 14*24 || cfg.Identity.SessionAbsoluteTTL.Hours() != 30*24 {
		t.Fatalf("session defaults: idle=%v abs=%v", cfg.Identity.SessionIdleTTL, cfg.Identity.SessionAbsoluteTTL)
	}
	if cfg.Identity.InvitationTTL.Hours() != 72 {
		t.Fatalf("invitation TTL: %v", cfg.Identity.InvitationTTL)
	}
	if !cfg.AI.Enabled || cfg.AI.Timeout != 90*time.Second || cfg.AI.BaseURL != "" {
		t.Fatalf("ai defaults wrong: %+v", cfg.AI)
	}

	cfg, err = parseConfig(envLookup(map[string]string{
		"APP_ENV": "development", "POC_DEV_MODE": "1",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.Identity.PocDevMode || cfg.Identity.CookieSecure {
		t.Fatalf("development POC defaults wrong: %+v", cfg.Identity)
	}
}

func TestAdminBootstrapViaPipeAndRefusal(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "data")
	input := "owner1\nMy Household\n" + ownerTestPW + "\n" + ownerTestPW + "\n"
	if err := runAdmin([]string{"bootstrap", "--data-dir", dir}, strings.NewReader(input), &strings.Builder{}); err != nil {
		t.Fatalf("bootstrap: %v", err)
	}
	// Second bootstrap must refuse (non-empty database).
	if err := runAdmin([]string{"bootstrap", "--data-dir", dir}, strings.NewReader(input), &strings.Builder{}); err == nil {
		t.Fatal("second bootstrap must refuse")
	} else if !strings.Contains(err.Error(), "bootstrap refused") {
		t.Fatalf("refusal reason: %v", err)
	}
	// Password was never on argv: the owner can log in with it.
	svc, closeFn, err := openAdminDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer closeFn()
	if _, err := svc.Login(context.Background(), identity.LoginRequest{LoginName: "owner1", Password: ownerTestPW}); err != nil {
		t.Fatalf("owner login after CLI bootstrap: %v", err)
	}
}

const ownerTestPW = "cli-bootstrap-password-1"

func TestAdminBootstrapPasswordMismatchLeavesEmptyDB(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "data")
	input := "owner1\n\n" + ownerTestPW + "\ndifferent-password-9\n"
	if err := runAdmin([]string{"bootstrap", "--data-dir", dir}, strings.NewReader(input), &strings.Builder{}); err == nil {
		t.Fatal("mismatched passwords must fail")
	}
	svc, closeFn, err := openAdminDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer closeFn()
	// No partial state: a correct bootstrap still succeeds.
	if _, _, err := svc.Bootstrap(context.Background(), "owner1", "H", ownerTestPW); err != nil {
		t.Fatalf("bootstrap after failed attempt: %v", err)
	}
}

func TestAdminRejectsDataDirMissingAndArgPasswords(t *testing.T) {
	if err := runAdmin([]string{"bootstrap"}, strings.NewReader(""), &strings.Builder{}); err == nil {
		t.Fatal("bootstrap without DATA_DIR must fail")
	}
	dir := filepath.Join(t.TempDir(), "data")
	if err := runAdmin([]string{"bootstrap", "--data-dir", dir, "somepassword"}, strings.NewReader(""), &strings.Builder{}); err == nil {
		t.Fatal("password-as-argument must be rejected")
	}
}

func TestParseConfigTrainingCredentialKeys(t *testing.T) {
	current := bytes.Repeat([]byte{1}, 32)
	previous := bytes.Repeat([]byte{2}, 32)
	b64 := func(b []byte) string { return base64.StdEncoding.EncodeToString(b) }

	cfg, err := parseConfig(envLookup(nil))
	if err != nil || len(cfg.TrainingCredentialKey) != 0 {
		t.Fatalf("default credential keys = %v err=%v, want empty", cfg.TrainingCredentialKey, err)
	}

	cfg, err = parseConfig(envLookup(map[string]string{"SPEEDIANCE_CREDENTIAL_KEY": b64(current)}))
	if err != nil {
		t.Fatal(err)
	}
	if len(cfg.TrainingCredentialKey) != 1 || !bytes.Equal(cfg.TrainingCredentialKey[0], current) {
		t.Fatalf("current key = %v, want single parsed key", cfg.TrainingCredentialKey)
	}

	cfg, err = parseConfig(envLookup(map[string]string{
		"SPEEDIANCE_CREDENTIAL_KEY":          b64(current),
		"SPEEDIANCE_CREDENTIAL_KEY_PREVIOUS": b64(previous),
	}))
	if err != nil {
		t.Fatal(err)
	}
	if len(cfg.TrainingCredentialKey) != 2 || !bytes.Equal(cfg.TrainingCredentialKey[0], current) || !bytes.Equal(cfg.TrainingCredentialKey[1], previous) {
		t.Fatalf("rotated keys = %v, want [current previous]", cfg.TrainingCredentialKey)
	}

	for name, env := range map[string]map[string]string{
		"malformed base64":         {"SPEEDIANCE_CREDENTIAL_KEY": "not-base64!"},
		"wrong length":             {"SPEEDIANCE_CREDENTIAL_KEY": b64([]byte("short"))},
		"previous malformed":       {"SPEEDIANCE_CREDENTIAL_KEY": b64(current), "SPEEDIANCE_CREDENTIAL_KEY_PREVIOUS": "not-base64!"},
		"previous without current": {"SPEEDIANCE_CREDENTIAL_KEY_PREVIOUS": b64(previous)},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := parseConfig(envLookup(env)); err == nil {
				t.Fatalf("expected startup refusal for %v", env)
			}
		})
	}
}
