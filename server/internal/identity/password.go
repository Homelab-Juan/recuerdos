package identity

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"golang.org/x/crypto/argon2"
)

// Stored hash is a PHC-style string so algorithm parameters travel with
// the hash (enables rehash-on-login when defaults are raised):
//
//	$argon2id$v=19$m=19456,t=2,p=1$<salt b64>$<key b64>
var errMalformedHash = errors.New("malformed password hash")

func encodeHash(p PasswordParams, salt, key []byte) string {
	enc := base64.RawStdEncoding
	return fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s",
		p.MemoryKiB, p.Iterations, p.Parallelism,
		enc.EncodeToString(salt), enc.EncodeToString(key))
}

func decodeHash(s string) (PasswordParams, []byte, []byte, error) {
	parts := strings.Split(s, "$")
	// ["", "argon2id", "v=19", "m=..,t=..,p=..", salt, key]
	if len(parts) != 6 || parts[1] != "argon2id" {
		return PasswordParams{}, nil, nil, errMalformedHash
	}
	var p PasswordParams
	for _, kv := range strings.Split(parts[3], ",") {
		k, v, found := strings.Cut(kv, "=")
		if !found {
			return PasswordParams{}, nil, nil, errMalformedHash
		}
		n, err := strconv.ParseUint(v, 10, 32)
		if err != nil {
			return PasswordParams{}, nil, nil, errMalformedHash
		}
		switch k {
		case "m":
			p.MemoryKiB = uint32(n)
		case "t":
			p.Iterations = uint32(n)
		case "p":
			p.Parallelism = uint8(n)
		default:
			return PasswordParams{}, nil, nil, errMalformedHash
		}
	}
	enc := base64.RawStdEncoding
	salt, err := enc.DecodeString(parts[4])
	if err != nil || len(salt) == 0 {
		return PasswordParams{}, nil, nil, errMalformedHash
	}
	key, err := enc.DecodeString(parts[5])
	if err != nil || len(key) == 0 {
		return PasswordParams{}, nil, nil, errMalformedHash
	}
	p.KeyLen = uint32(len(key))
	p.SaltLen = uint32(len(salt))
	if p.MemoryKiB == 0 || p.Iterations == 0 || p.Parallelism == 0 {
		return PasswordParams{}, nil, nil, errMalformedHash
	}
	return p, salt, key, nil
}

// HashPassword hashes pw with a fresh random salt under p.
func HashPassword(pw string, p PasswordParams) (string, error) {
	salt := make([]byte, p.SaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("salt: %w", err)
	}
	key := argon2.IDKey([]byte(pw), salt, p.Iterations, p.MemoryKiB, p.Parallelism, p.KeyLen)
	return encodeHash(p, salt, key), nil
}

// VerifyPassword reports whether pw matches the stored PHC hash. The
// comparison is constant-time over the derived key.
func VerifyPassword(pw, stored string) bool {
	p, salt, key, err := decodeHash(stored)
	if err != nil {
		return false
	}
	candidate := argon2.IDKey([]byte(pw), salt, p.Iterations, p.MemoryKiB, p.Parallelism, p.KeyLen)
	return subtle.ConstantTimeCompare(candidate, key) == 1
}

// NeedsRehash reports whether stored was produced with weaker/different
// parameters than p (memory or iterations increased, or parallelism/key
// length changed). On successful login such hashes are transparently
// replaced.
func NeedsRehash(stored string, p PasswordParams) bool {
	old, _, _, err := decodeHash(stored)
	if err != nil {
		return true
	}
	return old.MemoryKiB != p.MemoryKiB || old.Iterations != p.Iterations ||
		old.Parallelism != p.Parallelism || old.KeyLen != p.KeyLen
}

// dummyHash is a valid-format hash of a random throwaway password, used to
// spend comparable verification time for unknown login identifiers so
// responses do not form an existence/timing oracle. It is regenerated per
// process (value is irrelevant; only its cost matters).
func dummyHash(p PasswordParams) string {
	const throwaway = "dummy-password-for-timing-equalization-only"
	h, err := HashPassword(throwaway, p)
	if err != nil {
		// Fall back to a structurally valid literal with production
		// parameters; verification of it simply fails after deriving.
		return encodeHash(p, make([]byte, p.SaltLen), make([]byte, p.KeyLen))
	}
	return h
}
