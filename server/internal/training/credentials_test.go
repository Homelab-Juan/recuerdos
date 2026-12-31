package training

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func testMasterKey(seed byte) []byte {
	return bytes.Repeat([]byte{seed}, 32)
}

func testBinding(connID string) CredentialBinding {
	return CredentialBinding{
		HouseholdID:    "11111111-1111-4111-8111-111111111111",
		UserID:         "22222222-2222-4222-8222-222222222222",
		ConnectionID:   connID,
		ExternalUserID: "speediance-user-7",
	}
}

const testConnID = "123e4567-e89b-42d3-a456-426614174000"

func TestCredentialStoreEncryptsPerConnectionAndNeverWritesPlaintext(t *testing.T) {
	dir := t.TempDir()
	store, err := NewCredentialStore(dir, testMasterKey(1))
	if err != nil {
		t.Fatal(err)
	}
	if !store.Configured() {
		t.Fatal("store with a master key must be configured")
	}
	binding := testBinding(testConnID)
	creds := SpeedianceCredentials{Email: "owner@example.test", Password: "very-secret-password-9"}
	if err := store.Put(binding, creds); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "speediance", testConnID, "credentials.enc")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Errorf("credential file permissions = %o, want 600", info.Mode().Perm())
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(raw, []byte(creds.Email)) || bytes.Contains(raw, []byte(creds.Password)) {
		t.Fatalf("credential file contains plaintext: %s", raw)
	}
	var env credentialEnvelope
	if err := json.Unmarshal(raw, &env); err != nil {
		t.Fatalf("envelope: %v", err)
	}
	sum := sha256.Sum256(testMasterKey(1))
	wantKeyID := hex.EncodeToString(sum[:8])
	if env.V != 1 || env.KeyID != wantKeyID || len(env.Nonce) == 0 || len(env.Ciphertext) == 0 {
		t.Errorf("envelope header = v=%d key_id=%s nonce=%d ct=%d, want key_id=%s", env.V, env.KeyID, len(env.Nonce), len(env.Ciphertext), wantKeyID)
	}
	got, err := store.Get(binding)
	if err != nil || got.Email != creds.Email || got.Password != creds.Password {
		t.Fatalf("Get = %+v, err=%v", got, err)
	}
}

func TestCredentialStoreRejectsWrongKeyTamperAndBindingMismatch(t *testing.T) {
	dir := t.TempDir()
	store, err := NewCredentialStore(dir, testMasterKey(1))
	if err != nil {
		t.Fatal(err)
	}
	binding := testBinding(testConnID)
	creds := SpeedianceCredentials{Email: "owner@example.test", Password: "very-secret-password-9"}
	if err := store.Put(binding, creds); err != nil {
		t.Fatal(err)
	}

	wrongKey, err := NewCredentialStore(dir, testMasterKey(2))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := wrongKey.Get(binding); !errors.Is(err, ErrCredentialStorage) {
		t.Errorf("wrong key Get error = %v, want ErrCredentialStorage", err)
	}

	// AAD binds household/user/connection/external account: same ciphertext
	// under a different binding must not decrypt.
	for name, mutated := range map[string]CredentialBinding{
		"household": binding,
		"user":      binding,
		"external":  binding,
	} {
		switch name {
		case "household":
			mutated.HouseholdID = "33333333-3333-4333-8333-333333333333"
		case "user":
			mutated.UserID = "44444444-4444-4444-8444-444444444444"
		case "external":
			mutated.ExternalUserID = "speediance-user-8"
		}
		if _, err := store.Get(mutated); !errors.Is(err, ErrCredentialStorage) {
			t.Errorf("mismatched %s binding error = %v, want ErrCredentialStorage", name, err)
		}
	}

	// Tampering with ciphertext is rejected.
	path := filepath.Join(dir, "speediance", testConnID, "credentials.enc")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var env credentialEnvelope
	if err := json.Unmarshal(raw, &env); err != nil {
		t.Fatal(err)
	}
	env.Ciphertext[0] ^= 0xff
	tampered, _ := json.Marshal(env)
	if err := os.WriteFile(path, tampered, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Get(binding); !errors.Is(err, ErrCredentialStorage) {
		t.Errorf("tampered ciphertext error = %v, want ErrCredentialStorage", err)
	}
}

func TestCredentialStoreCrossConnectionSwapRejectedAndPermissionsEnforced(t *testing.T) {
	dir := t.TempDir()
	store, err := NewCredentialStore(dir, testMasterKey(1))
	if err != nil {
		t.Fatal(err)
	}
	idA := "123e4567-e89b-42d3-a456-426614174000"
	idB := "123e4567-e89b-42d3-a456-426614174001"
	bindingA, bindingB := testBinding(idA), testBinding(idB)
	if err := store.Put(bindingA, SpeedianceCredentials{Email: "a@example.test", Password: "password-a"}); err != nil {
		t.Fatal(err)
	}
	pathA := filepath.Join(dir, "speediance", idA, "credentials.enc")
	pathB := filepath.Join(dir, "speediance", idB, "credentials.enc")
	if err := os.MkdirAll(filepath.Dir(pathB), 0o700); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(pathA)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(pathB, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Get(bindingB); !errors.Is(err, ErrCredentialStorage) {
		t.Errorf("swapped credential file error = %v, want ErrCredentialStorage", err)
	}
	if err := os.Chmod(pathA, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Get(bindingA); !errors.Is(err, ErrCredentialStorage) {
		t.Errorf("broad permissions error = %v, want ErrCredentialStorage", err)
	}
}

func TestCredentialStoreUnconfiguredFailsClosedAndDeleteIsSafe(t *testing.T) {
	dir := t.TempDir()
	store, err := NewCredentialStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	if store.Configured() {
		t.Fatal("store without keys must not be configured")
	}
	binding := testBinding(testConnID)
	creds := SpeedianceCredentials{Email: "owner@example.test", Password: "secret"}
	if err := store.Put(binding, creds); !errors.Is(err, ErrCredentialStorage) {
		t.Errorf("unconfigured Put error = %v, want ErrCredentialStorage", err)
	}
	if _, err := store.Get(binding); !errors.Is(err, ErrCredentialStorage) {
		t.Errorf("unconfigured Get error = %v, want ErrCredentialStorage", err)
	}
	if _, err := NewCredentialStore(dir, []byte("short")); !errors.Is(err, ErrValidation) {
		t.Errorf("short key error = %v, want ErrValidation", err)
	}
	if err := store.Delete(testConnID); err != nil {
		t.Errorf("Delete on unconfigured/empty store error = %v", err)
	}
}

func TestCredentialStoreRotatesPreviousKeyLazily(t *testing.T) {
	dir := t.TempDir()
	oldStore, err := NewCredentialStore(dir, testMasterKey(1))
	if err != nil {
		t.Fatal(err)
	}
	binding := testBinding(testConnID)
	creds := SpeedianceCredentials{Email: "owner@example.test", Password: "secret-rotated"}
	if err := oldStore.Put(binding, creds); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "speediance", testConnID, "credentials.enc")
	oldRaw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	rotated, err := NewCredentialStore(dir, testMasterKey(2), testMasterKey(1))
	if err != nil {
		t.Fatal(err)
	}
	got, err := rotated.Get(binding)
	if err != nil || got.Email != creds.Email || got.Password != creds.Password {
		t.Fatalf("Get with previous key = %+v, err=%v", got, err)
	}
	newRaw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(oldRaw, newRaw) {
		t.Fatal("Get did not re-encrypt with the current key")
	}
	sum := sha256.Sum256(testMasterKey(2))
	var env credentialEnvelope
	if err := json.Unmarshal(newRaw, &env); err != nil || env.KeyID != hex.EncodeToString(sum[:8]) {
		t.Fatalf("rotated envelope key_id = %s, want current key", env.KeyID)
	}
	// The previous key alone can no longer read the rotated file.
	onlyOld, err := NewCredentialStore(dir, testMasterKey(1))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := onlyOld.Get(binding); !errors.Is(err, ErrCredentialStorage) {
		t.Errorf("old key after rotation error = %v, want ErrCredentialStorage", err)
	}
}

func TestCredentialStoreRejectsMalformedFiles(t *testing.T) {
	dir := t.TempDir()
	store, err := NewCredentialStore(dir, testMasterKey(1))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "speediance", testConnID, "credentials.enc")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("{not-json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Get(testBinding(testConnID)); !errors.Is(err, ErrCredentialStorage) {
		t.Errorf("malformed file error = %v, want ErrCredentialStorage", err)
	}
	if strings.Contains(ErrCredentialStorage.Error(), "secret") {
		t.Error("sentinel error leaks secret wording")
	}
}
