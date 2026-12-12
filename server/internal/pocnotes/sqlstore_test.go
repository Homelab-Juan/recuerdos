package pocnotes

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"recuerdos/internal/platform"
)

func openTestSQLiteStore(t *testing.T) (*SQLiteStore, interface{ Close() error }) {
	t.Helper()
	db, err := platform.OpenSQLite(filepath.Join(t.TempDir(), "test.sqlite"))
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := Migrate(context.Background(), db); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return NewSQLiteStore(db), db
}

func TestSQLiteStoreContract(t *testing.T) {
	s, cleanup := openTestSQLiteStore(t)
	defer cleanup.Close()
	ctx := context.Background()

	// Create + replay: one logical record.
	n := Note{ID: "n1", Text: "hello"}
	first, replay := mustCreate(t, s, "alice", "k1", n)
	if replay {
		t.Fatal("first delivery must not be a replay")
	}
	second, replay := mustCreate(t, s, "alice", "k1", n)
	if !replay || second.ID != first.ID || !second.CreatedAt.Equal(first.CreatedAt) {
		t.Fatalf("replay mismatch: %+v vs %+v replay=%v", first, second, replay)
	}
	list, _ := s.List(ctx, "alice")
	if len(list) != 1 {
		t.Fatalf("repeated delivery created %d notes, want 1", len(list))
	}

	// Same key, different payload -> ErrKeyReuse.
	_, _, err := s.CreateIdempotent(ctx, "alice", "k1",
		Fingerprint(Note{ID: "n1", Text: "CHANGED"}), Note{ID: "n1", Text: "CHANGED"})
	if !errors.Is(err, ErrKeyReuse) {
		t.Fatalf("want ErrKeyReuse, got %v", err)
	}

	// Same note id, different key -> ErrIDConflict.
	_, _, err = s.CreateIdempotent(ctx, "alice", "k2",
		Fingerprint(Note{ID: "n1", Text: "again"}), Note{ID: "n1", Text: "again"})
	if !errors.Is(err, ErrIDConflict) {
		t.Fatalf("want ErrIDConflict, got %v", err)
	}

	// Principal scoping: bob's namespace is independent.
	_, replay = mustCreate(t, s, "bob", "k1", Note{ID: "n1", Text: "hello"})
	if replay {
		t.Fatal("bob must not replay alice's idempotency entry")
	}
	bob, _ := s.List(ctx, "bob")
	if len(bob) != 1 {
		t.Fatalf("bob list: %d notes, want 1", len(bob))
	}
}

func TestSQLitePragmasAndIntegrity(t *testing.T) {
	s, cleanup := openTestSQLiteStore(t)
	defer cleanup.Close()
	db := s.db
	ctx := context.Background()

	var journal string
	if err := db.QueryRowContext(ctx, "PRAGMA journal_mode").Scan(&journal); err != nil || journal != "wal" {
		t.Fatalf("journal_mode = %q (err %v), want wal", journal, err)
	}
	var fk int
	if err := db.QueryRowContext(ctx, "PRAGMA foreign_keys").Scan(&fk); err != nil || fk != 1 {
		t.Fatalf("foreign_keys = %d (err %v), want 1", fk, err)
	}
	var busy int
	if err := db.QueryRowContext(ctx, "PRAGMA busy_timeout").Scan(&busy); err != nil || busy != 5000 {
		t.Fatalf("busy_timeout = %d (err %v), want 5000", busy, err)
	}

	// Foreign keys actually enforced: idempotency row for a missing note fails.
	if _, err := db.ExecContext(ctx,
		`INSERT INTO poc_idempotency (principal, operation, idem_key, fingerprint, note_id, created_at)
		 VALUES ('alice', 'poc.create_note', 'kx', 'fp', 'missing-note', '2026-01-01T00:00:00Z')`); err == nil {
		t.Fatal("FK violation was not enforced")
	}

	result, err := platform.IntegrityCheck(ctx, db)
	if err != nil || result != "ok" {
		t.Fatalf("integrity_check = %q err=%v, want ok", result, err)
	}
}

func TestSQLiteMigrateTwiceIsSafe(t *testing.T) {
	_, cleanup := openTestSQLiteStore(t)
	defer cleanup.Close()
	// openTestSQLiteStore already migrated once; migrate again via a fresh
	// store handles the "already at version" path.
	s, cleanup2 := openTestSQLiteStore(t)
	defer cleanup2.Close()
	if err := Migrate(context.Background(), s.db); err != nil {
		t.Fatalf("second migrate: %v", err)
	}
}
