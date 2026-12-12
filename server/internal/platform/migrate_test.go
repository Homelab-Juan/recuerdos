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

// M8 (migration 00004): a database at v3 with real M7 finance rows
// must upgrade with every row preserved, downgrade back to v3, and
// upgrade again — while the new composite FKs/triggers reject
// cross-household and scope-violating writes.
func TestMigrateFinanceIntegrityPreservesV3Data(t *testing.T) {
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
	if _, err := provider.UpTo(ctx, 3); err != nil {
		t.Fatalf("migrate to v3: %v", err)
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q, args...); err != nil {
			t.Fatalf("seed %q: %v", q, err)
		}
	}
	ts := "2026-01-01T00:00:00Z"
	exec(`INSERT INTO users (id, login_name, password_hash, created_at, updated_at) VALUES ('u1','alice','x',?,?),('u2','bob','x',?,?),('u3','carol','x',?,?)`, ts, ts, ts, ts, ts, ts)
	exec(`INSERT INTO households (id, name, created_at, updated_at) VALUES ('h1','Home',?,?),('h2','Other',?,?)`, ts, ts, ts, ts)
	exec(`INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at) VALUES ('m1','u1','h1','owner','active',?,?),('m2','u2','h1','member','active',?,?),('m3','u3','h2','owner','active',?,?)`, ts, ts, ts, ts, ts, ts)
	exec(`INSERT INTO finance_category_groups (id, household_id, name, created_by, updated_by, created_at, updated_at) VALUES ('g1','h1','Grp','u1','u1',?,?),('g2','h2','Grp2','u3','u3',?,?)`, ts, ts, ts, ts)
	exec(`INSERT INTO finance_categories (id, household_id, group_id, name, kind, created_by, updated_by, created_at, updated_at) VALUES ('c1','h1','g1','Food','expense','u1','u1',?,?)`, ts, ts)
	exec(`INSERT INTO finance_payees (id, household_id, name, scope, owner_user_id, created_by, updated_by, created_at, updated_at) VALUES ('p-shared','h1','Shop','shared',NULL,'u1','u1',?,?),('p-priv','h1','Secret','private','u1','u1','u1',?,?)`, ts, ts, ts, ts)
	exec(`INSERT INTO finance_accounts (id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, created_by, updated_by, created_at, updated_at) VALUES ('a-shared','h1','Joint','checking','EUR','shared',NULL,10000,'u1','u1',?,?),('a-priv','h1','Priv','savings','EUR','private','u1',0,'u1','u1',?,?),('a-h2','h2','OtherJoint','checking','EUR','shared',NULL,0,'u3','u3',?,?)`, ts, ts, ts, ts, ts, ts)
	exec(`INSERT INTO finance_transfers (id, household_id, created_by, created_at, updated_at) VALUES ('t1','h1','u1',?,?)`, ts, ts)
	txn := `INSERT INTO finance_transactions (id, household_id, account_id, transfer_id, type, amount_minor, currency_code, transaction_date, description, payee_id, category_id, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'EUR', '2026-01-02', '', ?, ?, 'u1','u1',?,?)`
	exec(txn, "tx-open", "h1", "a-shared", nil, "opening", 10000, nil, nil, ts, ts)
	exec(txn, "tx-exp", "h1", "a-priv", nil, "expense", -500, "p-priv", "c1", ts, ts)
	exec(txn, "tx-leg-from", "h1", "a-shared", "t1", "transfer_leg", -2000, nil, nil, ts, ts)
	exec(txn, "tx-leg-to", "h1", "a-priv", "t1", "transfer_leg", 2000, nil, nil, ts, ts)

	counts := func() (accounts, txns, transfers int) {
		t.Helper()
		if err := db.QueryRowContext(ctx, `SELECT (SELECT COUNT(*) FROM finance_accounts), (SELECT COUNT(*) FROM finance_transactions), (SELECT COUNT(*) FROM finance_transfers)`).Scan(&accounts, &txns, &transfers); err != nil {
			t.Fatal(err)
		}
		return accounts, txns, transfers
	}
	if a, x, tr := counts(); a != 3 || x != 4 || tr != 1 {
		t.Fatalf("v3 seed counts = %d/%d/%d", a, x, tr)
	}

	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("migrate to v4: %v", err)
	}
	if a, x, tr := counts(); a != 3 || x != 4 || tr != 1 {
		t.Fatalf("v4 counts = %d/%d/%d, want M7 rows preserved", a, x, tr)
	}
	var bal int64
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(SUM(amount_minor),0) FROM finance_transactions WHERE account_id='a-shared' AND voided_at IS NULL`).Scan(&bal); err != nil || bal != 8000 {
		t.Fatalf("shared balance after upgrade = %d (%v), want 8000", bal, err)
	}
	rows, err := db.QueryContext(ctx, `PRAGMA foreign_key_check`)
	if err != nil {
		t.Fatal(err)
	}
	fkBad := 0
	for rows.Next() {
		fkBad++
	}
	rows.Close()
	if fkBad != 0 {
		t.Fatalf("foreign_key_check reported %d violations after upgrade", fkBad)
	}

	expectErr := func(name, q string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q, args...); err == nil {
			t.Fatalf("%s: insert unexpectedly succeeded", name)
		}
	}
	// Cross-household transaction -> account.
	expectErr("cross-household account", txn, "tx-bad1", "h1", "a-h2", nil, "expense", -1, nil, nil, ts, ts)
	// Cross-household category group.
	expectErr("cross-household group", `INSERT INTO finance_categories (id, household_id, group_id, name, kind, created_by, updated_by, created_at, updated_at) VALUES ('c-bad','h1','g2','Bad','expense','u1','u1',?,?)`, ts, ts)
	// Private account whose owner is not a member of the household.
	expectErr("non-member private owner", `INSERT INTO finance_accounts (id, household_id, name, type, currency_code, visibility, owner_user_id, created_by, updated_by, created_at, updated_at) VALUES ('a-bad','h1','Bad','cash','EUR','private','u3','u1','u1',?,?)`, ts, ts)
	// Private payee referenced by a shared account (trigger).
	expectErr("private payee on shared", txn, "tx-bad2", "h1", "a-shared", nil, "expense", -1, "p-priv", nil, ts, ts)
	// transfer_leg without transfer_id (CHECK).
	expectErr("leg without transfer", txn, "tx-bad3", "h1", "a-shared", nil, "transfer_leg", -1, nil, nil, ts, ts)
	// Non-leg carrying a transfer_id (CHECK).
	expectErr("income with transfer", txn, "tx-bad4", "h1", "a-shared", "t1", "income", 1, nil, nil, ts, ts)

	// Downgrade to v3 preserves rows; upgrade again restores integrity.
	provider2, err := goose.NewProvider(goose.DialectSQLite3, db, dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := provider2.DownTo(ctx, 3); err != nil {
		t.Fatalf("down to v3: %v", err)
	}
	if a, x, tr := counts(); a != 3 || x != 4 || tr != 1 {
		t.Fatalf("after downgrade counts = %d/%d/%d", a, x, tr)
	}
	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("re-upgrade to v4: %v", err)
	}
	if a, x, tr := counts(); a != 3 || x != 4 || tr != 1 {
		t.Fatalf("after re-upgrade counts = %d/%d/%d", a, x, tr)
	}
}
