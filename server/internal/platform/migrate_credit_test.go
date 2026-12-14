package platform

import (
	"context"
	"io/fs"
	"testing"

	"github.com/pressly/goose/v3"
)

// M11 (migration 00008): a database at v7 with real finance rows
// must upgrade with every account/transaction preserved and
// balances unchanged, gain working credit-account rows, and reject
// a cross-household payment-account link via the composite FK.
func TestMigrateCreditPreservesV7Data(t *testing.T) {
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
	if _, err := provider.UpTo(ctx, 7); err != nil {
		t.Fatalf("migrate to v7: %v", err)
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q, args...); err != nil {
			t.Fatalf("seed %q: %v", q, err)
		}
	}
	ts := "2026-01-01T00:00:00Z"
	exec(`INSERT INTO users (id, login_name, password_hash, created_at, updated_at) VALUES ('u1','alice','x',?,?),('u2','bob','x',?,?)`, ts, ts, ts, ts)
	exec(`INSERT INTO households (id, name, created_at, updated_at) VALUES ('h1','Home',?,?),('h2','Other',?,?)`, ts, ts, ts, ts)
	exec(`INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at) VALUES ('m1','u1','h1','owner','active',?,?),('m2','u2','h2','owner','active',?,?)`, ts, ts, ts, ts)
	exec(`INSERT INTO finance_accounts (id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, created_by, updated_by, created_at, updated_at) VALUES ('a-pay','h1','Joint','checking','EUR','shared',NULL,10000,'u1','u1',?,?),('a-other','h2','OtherJoint','checking','EUR','shared',NULL,0,'u2','u2',?,?)`, ts, ts, ts, ts)
	exec(`INSERT INTO finance_transactions (id, household_id, account_id, type, amount_minor, currency_code, transaction_date, description, created_by, updated_by, created_at, updated_at) VALUES ('tx-open','h1','a-pay','opening',10000,'EUR','2026-01-01','','u1','u1',?,?)`, ts, ts)
	exec(`INSERT INTO finance_transactions (id, household_id, account_id, type, amount_minor, currency_code, transaction_date, description, created_by, updated_by, created_at, updated_at) VALUES ('tx-exp','h1','a-pay','expense',-2500,'EUR','2026-01-02','Shop','u1','u1',?,?)`, ts, ts)

	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("migrate to latest (00008): %v", err)
	}
	var accounts, txns int
	var bal int64
	if err := db.QueryRowContext(ctx, `SELECT (SELECT COUNT(*) FROM finance_accounts), (SELECT COUNT(*) FROM finance_transactions)`).Scan(&accounts, &txns); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(SUM(amount_minor),0) FROM finance_transactions WHERE account_id='a-pay'`).Scan(&bal); err != nil {
		t.Fatal(err)
	}
	if accounts != 2 || txns != 2 || bal != 7500 {
		t.Fatalf("preserved accounts=%d txns=%d bal=%d, want 2/2/7500", accounts, txns, bal)
	}
	// Credit columns are NULL for pre-existing asset accounts.
	var nulls int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM finance_accounts WHERE credit_limit_minor IS NULL AND payment_account_id IS NULL AND closing_day IS NULL`).Scan(&nulls); err != nil {
		t.Fatal(err)
	}
	if nulls != 2 {
		t.Fatalf("pre-existing accounts with NULL credit config = %d, want 2", nulls)
	}
	// A credit account with a same-household payment account works,
	// including a statement row.
	exec(`INSERT INTO finance_accounts (id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, credit_limit_minor, payment_account_id, closing_day, payment_delay_days, auto_settle, created_by, updated_by, created_at, updated_at) VALUES ('a-card','h1','Card','credit','EUR','shared',NULL,0,100000,'a-pay',26,5,1,'u1','u1',?,?)`, ts, ts)
	exec(`INSERT INTO finance_credit_statements (id, household_id, credit_account_id, period_key, nominal_close_date, effective_close_date, scheduled_payment_date, payment_account_id, amount_due_minor, status, created_by, updated_by, created_at, updated_at) VALUES ('st1','h1','a-card','2026-12-26','2026-12-26','2026-12-28','2027-01-02','a-pay',0,'awaiting_payment','u1','u1',?,?)`, ts, ts)
	// Cross-household payment account must be rejected by the FK.
	if _, err := db.ExecContext(ctx, `INSERT INTO finance_accounts (id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, credit_limit_minor, payment_account_id, closing_day, payment_delay_days, auto_settle, created_by, updated_by, created_at, updated_at) VALUES ('a-card2','h1','Bad','credit','EUR','shared',NULL,0,1000,'a-other',26,5,1,'u1','u1',?,?)`, ts, ts); err == nil {
		t.Fatal("cross-household payment_account_id accepted, want FK violation")
	}
	// Asset CHECK shape: credit fields on a checking account rejected.
	if _, err := db.ExecContext(ctx, `INSERT INTO finance_accounts (id, household_id, name, type, currency_code, visibility, credit_limit_minor, created_by, updated_by, created_at, updated_at) VALUES ('a-bad','h1','Bad2','checking','EUR','shared',1000,'u1','u1',?,?)`, ts, ts); err == nil {
		t.Fatal("credit fields on checking account accepted by CHECK")
	}
	// Migration 00009: payments relation exists, one transfer can
	// pay at most one statement, auto_settle backfilled from account.
	var paymentsTables int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='finance_credit_statement_payments'`).Scan(&paymentsTables); err != nil {
		t.Fatal(err)
	}
	if paymentsTables != 1 {
		t.Fatalf("payments table missing after 00009")
	}
	exec(`INSERT INTO finance_transfers (id, household_id, created_by, created_at, updated_at) VALUES ('tp1','h1','u1',?,?)`, ts, ts)
	exec(`INSERT INTO finance_credit_statement_payments (household_id, statement_id, transfer_id, amount_minor, created_at) VALUES ('h1','st1','tp1',500,?)`, ts)
	if _, err := db.ExecContext(ctx, `INSERT INTO finance_credit_statement_payments (household_id, statement_id, transfer_id, amount_minor, created_at) VALUES ('h1','st1','tp1',500,?)`, ts); err == nil {
		t.Fatal("duplicate statement payment for same transfer accepted")
	}
	var stmtAuto int
	if err := db.QueryRowContext(ctx, `SELECT auto_settle FROM finance_credit_statements WHERE id='st1'`).Scan(&stmtAuto); err != nil || stmtAuto != 1 {
		t.Fatalf("statement auto_settle backfill = %d (%v), want 1 from account", stmtAuto, err)
	}
	// Re-running migrations is a no-op success.
	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("re-migrate: %v", err)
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
		t.Fatalf("foreign_key_check violations after 00008: %d", fkBad)
	}
}
