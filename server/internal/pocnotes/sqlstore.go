package pocnotes

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"recuerdos/internal/platform"
)

// Migrate applies the shared migration series (see platform.Migrate).
// Retained for existing callers/tests; the series now lives in
// internal/platform/migrations so M6 tables share one goose version line.
func Migrate(ctx context.Context, db *sql.DB) error {
	return platform.Migrate(ctx, db)
}

// SQLiteStore is the durable Slice-3 Store implementation.
type SQLiteStore struct {
	db *sql.DB
}

func NewSQLiteStore(db *sql.DB) *SQLiteStore { return &SQLiteStore{db: db} }

func (s *SQLiteStore) CreateIdempotent(ctx context.Context, principal, key, fingerprint string, note Note) (Note, bool, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Note{}, false, err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit

	var prevFingerprint, prevNoteID string
	err = tx.QueryRowContext(ctx,
		`SELECT fingerprint, note_id FROM poc_idempotency
		 WHERE principal = ? AND operation = ? AND idem_key = ?`,
		principal, OperationCreateNote, key,
	).Scan(&prevFingerprint, &prevNoteID)
	switch {
	case err == nil:
		if prevFingerprint != fingerprint {
			return Note{}, false, fmt.Errorf("%w", ErrKeyReuse)
		}
		stored, err := scanNote(tx.QueryRowContext(ctx,
			`SELECT id, text, created_at FROM poc_notes WHERE principal = ? AND id = ?`,
			principal, prevNoteID))
		if err != nil {
			return Note{}, false, err
		}
		return stored, true, nil
	case errors.Is(err, sql.ErrNoRows):
		// Fresh key: fall through to insert path.
	default:
		return Note{}, false, err
	}

	createdAt := note.CreatedAt
	if createdAt.IsZero() {
		createdAt = time.Now().UTC()
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO poc_notes (principal, id, text, created_at) VALUES (?, ?, ?, ?)`,
		principal, note.ID, note.Text, createdAt.Format(time.RFC3339Nano),
	); err != nil {
		// No explicit UNIQUE handling beyond message match: the PK is
		// (principal, id), so a constraint failure here means the note id
		// already exists for this principal under another key. A race
		// could also surface as a constraint on the idempotency insert,
		// treated the same way by the caller semantics.
		return Note{}, false, fmt.Errorf("%w: %v", ErrIDConflict, err)
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO poc_idempotency (principal, operation, idem_key, fingerprint, note_id, created_at)
		 VALUES (?, ?, ?, ?, ?, ?)`,
		principal, OperationCreateNote, key, fingerprint, note.ID, createdAt.Format(time.RFC3339Nano),
	); err != nil {
		return Note{}, false, fmt.Errorf("%w: %v", ErrIDConflict, err)
	}
	if err := tx.Commit(); err != nil {
		return Note{}, false, err
	}
	stored := note
	stored.CreatedAt = createdAt
	return stored, false, nil
}

func (s *SQLiteStore) List(ctx context.Context, principal string) ([]Note, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, text, created_at FROM poc_notes
		 WHERE principal = ? ORDER BY created_at, id`, principal)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Note{}
	for rows.Next() {
		n, err := scanNoteRows(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

type rowScanner interface{ Scan(dest ...any) error }

func parseNote(s rowScanner) (Note, error) {
	var n Note
	var createdAt string
	if err := s.Scan(&n.ID, &n.Text, &createdAt); err != nil {
		return Note{}, err
	}
	t, err := time.Parse(time.RFC3339Nano, createdAt)
	if err != nil {
		return Note{}, fmt.Errorf("parse created_at: %w", err)
	}
	n.CreatedAt = t
	return n, nil
}

func scanNote(row *sql.Row) (Note, error)       { return parseNote(row) }
func scanNoteRows(rows *sql.Rows) (Note, error) { return parseNote(rows) }
