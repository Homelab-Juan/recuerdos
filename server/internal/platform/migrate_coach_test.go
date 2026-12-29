package platform

import (
	"context"
	"io/fs"
	"testing"

	"github.com/pressly/goose/v3"
)

// ADR 0026 S4: the coach's records table travels with the rest of the
// migrations — Up creates it, Down drops it, and the round trip keeps the
// database honest in both directions.
func TestMigrateCoachUpDown(t *testing.T) {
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

	tableExists := func(name string) bool {
		var n string
		err := db.QueryRowContext(ctx,
			`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, name).Scan(&n)
		return err == nil
	}

	// Up to v16 (the engine document): the coach table does not exist yet.
	if _, err := provider.UpTo(ctx, 16); err != nil {
		t.Fatalf("migrate to v16: %v", err)
	}
	if tableExists("coach_records") {
		t.Fatal("coach_records should not exist at v16")
	}

	// One more version: the table appears with the columns the service
	// writes, and a row can be inserted under the owner scope. The FK
	// lands on household_memberships, so the scope must exist first.
	if _, err := provider.UpTo(ctx, 17); err != nil {
		t.Fatalf("migrate to v17: %v", err)
	}
	if !tableExists("coach_records") {
		t.Fatal("coach_records should exist at v17")
	}
	for _, column := range []string{
		"household_id", "owner_user_id", "daily_date", "daily_count",
		"current_job", "pending", "history", "snapshots", "updated_at",
	} {
		var found string
		err := db.QueryRowContext(ctx, `SELECT name FROM pragma_table_info('coach_records') WHERE name = ?`, column).Scan(&found)
		if err != nil {
			t.Fatalf("column %s missing: %v", column, err)
		}
	}
	if _, err := db.ExecContext(ctx,
		`INSERT INTO users (id, login_name, password_hash, created_at, updated_at)
		 VALUES ('u1', 'u1', 'x', 't', 't')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx,
		`INSERT INTO households (id, name, created_at, updated_at) VALUES ('h1', 'Home', 't', 't')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx,
		`INSERT INTO household_memberships (id, user_id, household_id, role, created_at, updated_at)
		 VALUES ('m1', 'u1', 'h1', 'owner', 't', 't')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx,
		`INSERT INTO coach_records (household_id, owner_user_id, daily_count, history, snapshots, updated_at)
		 VALUES ('h1', 'u1', 0, '[]', '[]', '2026-12-29T00:00:00Z')`); err != nil {
		t.Fatalf("insert into coach_records: %v", err)
	}

	// Down again: the table goes with it.
	if _, err := provider.DownTo(ctx, 16); err != nil {
		t.Fatalf("down to v16: %v", err)
	}
	if tableExists("coach_records") {
		t.Fatal("coach_records should be gone after Down")
	}

	// Up once more, and the platform's own Migrate is idempotent on top.
	if _, err := provider.UpTo(ctx, 17); err != nil {
		t.Fatalf("migrate to v17 again: %v", err)
	}
	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("Migrate on top: %v", err)
	}
	if !tableExists("coach_records") {
		t.Fatal("coach_records should exist after the second Up")
	}
}
