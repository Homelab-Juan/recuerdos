// Package platform owns process-wide infrastructure: database access,
// HTTP middleware, logging and configuration helpers.
package platform

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	_ "modernc.org/sqlite" // pure-Go driver, driver name "sqlite" (CGO_ENABLED=0)
)

// OpenSQLite opens the authoritative SQLite database with the deliberate
// connection policy for this single-instance application:
//
//   - WAL journal mode (concurrent readers + one writer; required by
//     Litestream replication),
//   - foreign keys enforced on every connection,
//   - busy_timeout 5000ms (writers wait instead of failing instantly),
//   - synchronous NORMAL (WAL-safe, durable across app crashes; the
//     deployment-level power-loss policy is an operations decision),
//   - exactly ONE open connection: SQLite has a single writer, and a
//     bounded pool avoids per-connection cache/libc overhead piles and
//     SQLITE_BUSY churn under this driver's architecture. The workload
//     is a single-instance modular monolith; revisit only with load
//     evidence.
func OpenSQLite(path string) (*sql.DB, error) {
	dsn := "file:" + path +
		"?_pragma=journal_mode(WAL)" +
		"&_pragma=foreign_keys(1)" +
		"&_pragma=busy_timeout(5000)" +
		"&_pragma=synchronous(NORMAL)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	db.SetMaxOpenConns(1)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		db.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}
	return db, nil
}

// Ping is the readiness probe for the database.
func Ping(ctx context.Context, db *sql.DB) bool {
	if db == nil {
		return false
	}
	pingCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	return db.PingContext(pingCtx) == nil
}

// IntegrityCheck runs PRAGMA integrity_check and returns its single-row
// result ("ok" for a healthy database). Used by recovery tooling/tests.
func IntegrityCheck(ctx context.Context, db *sql.DB) (string, error) {
	var result string
	// constant SQL, no user input
	row := db.QueryRowContext(ctx, "PRAGMA integrity_check")
	if err := row.Scan(&result); err != nil {
		return "", fmt.Errorf("integrity_check: %w", err)
	}
	return strings.TrimSpace(result), nil
}
