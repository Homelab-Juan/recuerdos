// Package pocnotes is the Slice-2/3 demonstrator record store: disposable
// notes used only to prove TanStack DB offline persistence + idempotent
// delivery. It is NOT the finance data model and must not grow into one.
package pocnotes

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"sync"
	"time"
)

// Note is the disposable demonstrator record.
type Note struct {
	ID        string    `json:"id"`
	Text      string    `json:"text"`
	CreatedAt time.Time `json:"createdAt"`
}

// OperationCreateNote scopes idempotency keys to this operation.
const OperationCreateNote = "poc.create_note"

var (
	// ErrKeyReuse: same idempotency key, different payload fingerprint.
	ErrKeyReuse = errors.New("idempotency key reused with a different payload")
	// ErrIDConflict: note ID already exists for this principal under another key.
	ErrIDConflict = errors.New("note id already exists for this principal")
)

// Fingerprint returns a stable hash of the canonical create payload.
// Field order and separators are part of the contract domain separator.
func Fingerprint(n Note) string {
	h := sha256.Sum256([]byte("poc.create_note\x00" + n.ID + "\x00" + n.Text))
	return hex.EncodeToString(h[:])
}

// Store is the persistence boundary. Slice 3 implements it over SQLite;
// handlers depend only on this interface.
type Store interface {
	// CreateIdempotent atomically stores the note and the idempotency
	// result. A replay (same principal+key+fingerprint) returns the
	// original note with replay=true. Different fingerprint → ErrKeyReuse.
	CreateIdempotent(ctx context.Context, principal, idempotencyKey, fingerprint string, note Note) (stored Note, replay bool, err error)
	List(ctx context.Context, principal string) ([]Note, error)
}

type idemEntry struct {
	fingerprint string
	note        Note
}

type noteKey struct {
	principal string
	id        string
}

type idemKey struct {
	principal string
	operation string
	key       string
}

// MemoryStore is the Slice-2 in-memory Store (state lost on restart; the
// Slice-3 SQLite store is the durable demonstrator).
type MemoryStore struct {
	mu    sync.Mutex
	notes map[noteKey]Note
	idem  map[idemKey]idemEntry
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{notes: map[noteKey]Note{}, idem: map[idemKey]idemEntry{}}
}

func (s *MemoryStore) CreateIdempotent(_ context.Context, principal, key, fingerprint string, note Note) (Note, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	ik := idemKey{principal, OperationCreateNote, key}
	if prev, ok := s.idem[ik]; ok {
		if prev.fingerprint != fingerprint {
			return Note{}, false, fmt.Errorf("%w", ErrKeyReuse)
		}
		return prev.note, true, nil
	}
	nk := noteKey{principal, note.ID}
	if _, exists := s.notes[nk]; exists {
		return Note{}, false, fmt.Errorf("%w", ErrIDConflict)
	}
	stored := note
	if stored.CreatedAt.IsZero() {
		stored.CreatedAt = time.Now().UTC()
	}
	s.notes[nk] = stored
	s.idem[ik] = idemEntry{fingerprint: fingerprint, note: stored}
	return stored, false, nil
}

func (s *MemoryStore) List(_ context.Context, principal string) ([]Note, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Note{}
	for k, n := range s.notes {
		if k.principal == principal {
			out = append(out, n)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].ID < out[j].ID
		}
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out, nil
}
