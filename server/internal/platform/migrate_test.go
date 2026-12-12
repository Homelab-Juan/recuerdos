package platform

import (
	"context"
	"database/sql"
	"io/fs"
	"testing"

	"github.com/pressly/goose/v3"
)

// A database created by the pre-M6 binary (goose version 1, poc tables
// only) must gain the M6 tables without losing existing rows.
func TestMigrateFromV1PreservesData(t *testing.T) {
	db, err := OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()

	dir, err := fs.Sub(migrationsFS, "migrations")
	if err != nil {
		t.Fatal(err)
	}
	provider, err := goose.NewProvider(goose.DialectSQLite3, db, dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := provider.UpTo(ctx, 1); err != nil {
		t.Fatalf("migrate to v1: %v", err)
	}
	if _, err := db.ExecContext(ctx,
		`INSERT INTO poc_notes (principal, id, text, created_at) VALUES ('alice', 'n1', 'keep me', '2026-01-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	// Also prove M6 tables do not exist yet.
	if _, err := db.ExecContext(ctx, `INSERT INTO users (id, login_name, password_hash, created_at, updated_at) VALUES ('x','x','x','t','t')`); err == nil {
		t.Fatal("users table should not exist at v1")
	}

	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("migrate to latest: %v", err)
	}
	var text string
	if err := db.QueryRowContext(ctx, `SELECT text FROM poc_notes WHERE id = 'n1'`).Scan(&text); err != nil {
		t.Fatalf("v1 row lost: %v", err)
	}
	if text != "keep me" {
		t.Fatalf("v1 row corrupted: %q", text)
	}
	for _, table := range []string{"users", "households", "household_memberships", "sessions", "invitations", "password_recovery_tokens", "audit_events"} {
		var name string
		if err := db.QueryRowContext(ctx,
			`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, table).Scan(&name); err != nil {
			t.Fatalf("table %s missing after upgrade: %v", table, err)
		}
	}
	// Idempotent: running again is a no-op success.
	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("re-migrate: %v", err)
	}
	_ = sql.ErrNoRows
}
