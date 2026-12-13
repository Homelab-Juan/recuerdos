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

// M10.6 (migration 00005): health tables appear on upgrade from v4 with
// existing rows preserved, enforce FK/CHECK/active-only uniqueness, and
// drop cleanly on downgrade to v4 (temp-database test only — production
// rollback is restore-from-backup, never live goose-down).
func TestMigrateHealthPreservesV4Data(t *testing.T) {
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
	if _, err := provider.UpTo(ctx, 4); err != nil {
		t.Fatalf("migrate to v4: %v", err)
	}
	ts := "2026-01-01T00:00:00Z"
	if _, err := db.ExecContext(ctx, `INSERT INTO users (id, login_name, password_hash, created_at, updated_at) VALUES ('u1','alice','x',?,?)`, ts, ts); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO households (id, name, created_at, updated_at) VALUES ('h1','Home',?,?)`, ts, ts); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at) VALUES ('m1','u1','h1','owner','active',?,?)`, ts, ts); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("migrate to v5: %v", err)
	}
	var v int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&v); err != nil || v != 1 {
		t.Fatalf("v4 user lost: %d %v", v, err)
	}
	for _, table := range []string{"health_bindings", "health_device_credentials", "health_pairing_tokens",
		"health_measurement_events", "health_metric_values", "health_profile_snapshots", "health_idempotency"} {
		var name string
		if err := db.QueryRowContext(ctx, `SELECT name FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&name); err != nil {
			t.Fatalf("health table %s missing: %v", table, err)
		}
	}
	slot := make([]byte, 32)
	ins := `INSERT INTO health_bindings (id, household_id, owner_user_id, origin_system, slot_digest, state, created_at, updated_at)
		VALUES (?, 'h1', 'u1', 'okok', ?, 'active', ?, ?)`
	if _, err := db.ExecContext(ctx, ins, "b1", slot, ts, ts); err != nil {
		t.Fatalf("binding insert: %v", err)
	}
	expectErr := func(name, q string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q, args...); err == nil {
			t.Fatalf("%s unexpectedly succeeded", name)
		}
	}
	expectErr("second active binding", ins, "b2", make([]byte, 32), ts, ts)
	expectErr("short slot digest", ins, "b3", []byte("short"), ts, ts)
	expectErr("non-member binding", `INSERT INTO health_bindings (id, household_id, owner_user_id, origin_system, state, created_at, updated_at)
		VALUES ('b4','h1','ghost','okok','active',?,?)`, ts, ts)
	expectErr("bad origin", `INSERT INTO health_bindings (id, household_id, owner_user_id, origin_system, state, created_at, updated_at)
		VALUES ('b5','h1','u1','other','active',?,?)`, ts, ts)
	rows, err := db.QueryContext(ctx, `PRAGMA foreign_key_check`)
	if err != nil {
		t.Fatal(err)
	}
	bad := 0
	for rows.Next() {
		bad++
	}
	rows.Close()
	if bad != 0 {
		t.Fatalf("foreign_key_check violations: %d", bad)
	}
	provider2, err := goose.NewProvider(goose.DialectSQLite3, db, dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := provider2.DownTo(ctx, 4); err != nil {
		t.Fatalf("down to v4: %v", err)
	}
	var name string
	if err := db.QueryRowContext(ctx, `SELECT name FROM sqlite_master WHERE type='table' AND name='health_bindings'`).Scan(&name); err == nil {
		t.Fatal("health table survived downgrade")
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&v); err != nil || v != 1 {
		t.Fatalf("downgrade lost v4 data: %d %v", v, err)
	}
	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("re-upgrade to v5: %v", err)
	}
}

// M10.8 (migration 00006): the owner-scope table appears on upgrade
// from v5 with existing rows preserved, enforces one scope per
// (household, owner) plus global scope uniqueness and the membership
// FK, and drops cleanly on downgrade to v5 (temp DB only).
func TestMigrateOwnerScopePreservesV5Data(t *testing.T) {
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
	if _, err := provider.UpTo(ctx, 5); err != nil {
		t.Fatalf("migrate to v5: %v", err)
	}
	ts := "2026-01-01T00:00:00Z"
	if _, err := db.ExecContext(ctx, `INSERT INTO users (id, login_name, password_hash, created_at, updated_at) VALUES ('u1','alice','x',?,?),('u2','bob','x',?,?)`, ts, ts, ts, ts); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO households (id, name, created_at, updated_at) VALUES ('h1','Home',?,?)`, ts, ts); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at) VALUES ('m1','u1','h1','owner','active',?,?),('m2','u2','h1','member','active',?,?)`, ts, ts, ts, ts); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("migrate to v6: %v", err)
	}
	var users int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&users); err != nil || users != 2 {
		t.Fatalf("v5 users lost: %d %v", users, err)
	}
	ins := `INSERT INTO health_owner_scopes (household_id, owner_user_id, owner_scope, created_at)
		VALUES (?, ?, ?, ?)`
	if _, err := db.ExecContext(ctx, ins, "h1", "u1", "hscope_testscope1", ts); err != nil {
		t.Fatalf("scope insert: %v", err)
	}
	expectErr := func(name, q string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q, args...); err == nil {
			t.Fatalf("%s unexpectedly succeeded", name)
		}
	}
	expectErr("second scope for owner", ins, "h1", "u1", "hscope_testscope2", ts)
	expectErr("same scope for other owner", ins, "h1", "u2", "hscope_testscope1", ts)
	expectErr("non-member scope", ins, "h1", "ghost", "hscope_testscope3", ts)
	expectErr("empty scope", ins, "h1", "u2", "", ts)

	rows, err := db.QueryContext(ctx, `PRAGMA foreign_key_check`)
	if err != nil {
		t.Fatal(err)
	}
	bad := 0
	for rows.Next() {
		bad++
	}
	rows.Close()
	if bad != 0 {
		t.Fatalf("foreign_key_check violations: %d", bad)
	}
	provider2, err := goose.NewProvider(goose.DialectSQLite3, db, dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := provider2.DownTo(ctx, 5); err != nil {
		t.Fatalf("down to v5: %v", err)
	}
	var name string
	if err := db.QueryRowContext(ctx, `SELECT name FROM sqlite_master WHERE type='table' AND name='health_owner_scopes'`).Scan(&name); err == nil {
		t.Fatal("owner scope table survived downgrade")
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&users); err != nil || users != 2 {
		t.Fatalf("downgrade lost v5 data: %d %v", users, err)
	}
	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("re-upgrade to v6: %v", err)
	}
	if _, err := db.ExecContext(ctx, ins, "h1", "u1", "hscope_testscope1", ts); err != nil {
		t.Fatalf("scope insert after re-upgrade: %v", err)
	}
}
