package training

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// SpeedianceCredentials is the opt-in account material needed to refresh an
// expired Speediance session token. It is only retained encrypted at rest
// and is never exposed through API DTOs, logs or audit records (ADR 0030).
type SpeedianceCredentials struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// CredentialBinding binds a ciphertext to exactly one owner connection and
// external account. A file copied to another connection or user does not
// decrypt because both the derived key and the AEAD additional data include
// these fields.
type CredentialBinding struct {
	HouseholdID    string
	UserID         string
	ConnectionID   string
	ExternalUserID string
}

// CredentialStore encrypts opt-in Speediance credentials with AES-256-GCM.
// One deployment master key is configured (plus an optional previous key for
// rotation); each connection gets a derived key via HKDF-SHA256. Master keys
// live outside DATA_DIR and SQLite.
type CredentialStore struct {
	Dir    string
	keys   [][]byte
	keyIDs []string
}

type credentialEnvelope struct {
	V          int    `json:"v"`
	KeyID      string `json:"key_id"`
	Nonce      []byte `json:"nonce"`
	Ciphertext []byte `json:"ciphertext"`
}

const credentialKeyVersion = 1

// NewCredentialStore validates optional master keys (each must be exactly 32
// bytes). With no keys the store is unconfigured and Put/Get fail closed;
// callers may still construct it so Status reports availability honestly.
func NewCredentialStore(dir string, masterKeys ...[]byte) (*CredentialStore, error) {
	if dir == "" {
		return nil, fmt.Errorf("%w: credential store directory required", ErrValidation)
	}
	store := &CredentialStore{Dir: dir}
	for _, key := range masterKeys {
		if key == nil {
			continue
		}
		if len(key) != 32 {
			return nil, fmt.Errorf("%w: credential master key must be exactly 32 bytes", ErrValidation)
		}
		sum := sha256.Sum256(key)
		store.keys = append(store.keys, append([]byte(nil), key...))
		store.keyIDs = append(store.keyIDs, hex.EncodeToString(sum[:8]))
	}
	return store, nil
}

func (s *CredentialStore) Configured() bool {
	return s != nil && len(s.keys) > 0
}

func (s *CredentialStore) path(id string) (string, error) {
	if !uuidRe.MatchString(id) {
		return "", fmt.Errorf("%w: invalid connection id", ErrValidation)
	}
	return filepath.Join(s.Dir, "speediance", id, "credentials.enc"), nil
}

func credentialAAD(keyID string, b CredentialBinding) []byte {
	return []byte("recuerdos-speediance-cred-v1|" + keyID + "|" +
		b.HouseholdID + "|" + b.UserID + "|" + b.ConnectionID + "|" + b.ExternalUserID)
}

func credentialInfo(b CredentialBinding) string {
	return "recuerdos-speediance-cred-v1|" + b.HouseholdID + "|" + b.UserID + "|" + b.ConnectionID
}

func deriveCredentialKey(master []byte, b CredentialBinding) ([]byte, error) {
	return hkdf.Key(sha256.New, master, []byte(b.ConnectionID), credentialInfo(b), 32)
}

func validateCredentialBinding(b CredentialBinding) error {
	if b.HouseholdID == "" || b.UserID == "" || b.ExternalUserID == "" || !uuidRe.MatchString(b.ConnectionID) {
		return fmt.Errorf("%w: incomplete credential binding", ErrValidation)
	}
	return nil
}

func (s *CredentialStore) keyIndex(keyID string) int {
	for i, id := range s.keyIDs {
		if id == keyID {
			return i
		}
	}
	return -1
}

func (s *CredentialStore) seal(binding CredentialBinding, creds SpeedianceCredentials, keyIndex int) ([]byte, error) {
	derived, err := deriveCredentialKey(s.keys[keyIndex], binding)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(derived)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	plaintext, err := json.Marshal(creds)
	if err != nil {
		return nil, err
	}
	keyID := s.keyIDs[keyIndex]
	ciphertext := gcm.Seal(nil, nonce, plaintext, credentialAAD(keyID, binding))
	for i := range plaintext {
		plaintext[i] = 0
	}
	envelope := credentialEnvelope{V: credentialKeyVersion, KeyID: keyID, Nonce: nonce, Ciphertext: ciphertext}
	return json.Marshal(envelope)
}

func (s *CredentialStore) writeFile(p string, body []byte) error {
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	tmp := p + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(body); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Chmod(0o600); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, p)
}

// Put encrypts and atomically writes the credentials for one connection using
// the current master key.
func (s *CredentialStore) Put(binding CredentialBinding, creds SpeedianceCredentials) error {
	if err := validateCredentialBinding(binding); err != nil {
		return err
	}
	if creds.Email == "" || creds.Password == "" {
		return fmt.Errorf("%w: email and password are required", ErrValidation)
	}
	if !s.Configured() {
		return ErrCredentialStorage
	}
	p, err := s.path(binding.ConnectionID)
	if err != nil {
		return err
	}
	body, err := s.seal(binding, creds, 0)
	if err != nil {
		return fmt.Errorf("%w: encrypt failed", ErrCredentialStorage)
	}
	if err := s.writeFile(p, body); err != nil {
		return fmt.Errorf("%w: write failed", ErrCredentialStorage)
	}
	return nil
}

// Get decrypts the stored credentials bound to this connection. A file
// encrypted with the previous master key is lazily re-encrypted with the
// current key after a successful read.
func (s *CredentialStore) Get(binding CredentialBinding) (SpeedianceCredentials, error) {
	if err := validateCredentialBinding(binding); err != nil {
		return SpeedianceCredentials{}, err
	}
	if !s.Configured() {
		return SpeedianceCredentials{}, ErrCredentialStorage
	}
	p, err := s.path(binding.ConnectionID)
	if err != nil {
		return SpeedianceCredentials{}, err
	}
	info, err := os.Stat(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return SpeedianceCredentials{}, ErrCredentialStorage
		}
		return SpeedianceCredentials{}, fmt.Errorf("%w: read failed", ErrCredentialStorage)
	}
	if info.Mode().Perm()&0o077 != 0 {
		return SpeedianceCredentials{}, fmt.Errorf("%w: credential file permissions are too broad", ErrCredentialStorage)
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		return SpeedianceCredentials{}, fmt.Errorf("%w: read failed", ErrCredentialStorage)
	}
	var env credentialEnvelope
	if err := json.Unmarshal(raw, &env); err != nil || env.V != credentialKeyVersion || len(env.Nonce) == 0 || len(env.Ciphertext) == 0 {
		return SpeedianceCredentials{}, fmt.Errorf("%w: malformed credential envelope", ErrCredentialStorage)
	}
	idx := s.keyIndex(env.KeyID)
	if idx < 0 {
		return SpeedianceCredentials{}, fmt.Errorf("%w: unknown credential key", ErrCredentialStorage)
	}
	derived, err := deriveCredentialKey(s.keys[idx], binding)
	if err != nil {
		return SpeedianceCredentials{}, ErrCredentialStorage
	}
	block, err := aes.NewCipher(derived)
	if err != nil {
		return SpeedianceCredentials{}, ErrCredentialStorage
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return SpeedianceCredentials{}, ErrCredentialStorage
	}
	if len(env.Nonce) != gcm.NonceSize() {
		return SpeedianceCredentials{}, fmt.Errorf("%w: malformed credential nonce", ErrCredentialStorage)
	}
	plaintext, err := gcm.Open(nil, env.Nonce, env.Ciphertext, credentialAAD(env.KeyID, binding))
	if err != nil {
		return SpeedianceCredentials{}, fmt.Errorf("%w: credential decryption failed", ErrCredentialStorage)
	}
	defer func() {
		for i := range plaintext {
			plaintext[i] = 0
		}
	}()
	var creds SpeedianceCredentials
	if err := json.Unmarshal(plaintext, &creds); err != nil || creds.Email == "" || creds.Password == "" {
		return SpeedianceCredentials{}, fmt.Errorf("%w: malformed credential payload", ErrCredentialStorage)
	}
	if idx > 0 {
		if body, err := s.seal(binding, creds, 0); err == nil {
			_ = s.writeFile(p, body)
		}
	}
	return creds, nil
}

// Delete removes the encrypted credential file for one connection. It is
// safe to call when nothing is stored or when storage is unconfigured.
func (s *CredentialStore) Delete(id string) error {
	if !uuidRe.MatchString(id) {
		return fmt.Errorf("%w: invalid connection id", ErrValidation)
	}
	p := filepath.Join(s.Dir, "speediance", id, "credentials.enc")
	if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	// Best-effort cleanup of the per-connection directory once empty.
	_ = os.Remove(filepath.Join(s.Dir, "speediance", id))
	return nil
}
