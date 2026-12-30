package platform

import (
	"context"
	"io/fs"
	"strings"
	"testing"

	"github.com/pressly/goose/v3"
)

// ADR 0027 D6 M5: the search FTS migration (00025) backfills the rows
// that exist at its version — live transcript messages and the whole
// seeded evidence KB — and ships FTS5 only. Up to v24 the rows exist
// without the index; one more version indexes exactly the searchable
// rows (the redacted line stays out: the live-only invariant is the
// migration's, not a later store concern).
func TestMigrateSearchFTSBackfill(t *testing.T) {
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

	// v24: the transcript + evidence rows exist, no FTS tables yet.
	if _, err := provider.UpTo(ctx, 24); err != nil {
		t.Fatalf("migrate to v24: %v", err)
	}
	var n int
	err = db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM sqlite_master WHERE name IN ('ai_message_fts','ai_evidence_fts')`).Scan(&n)
	if err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("FTS tables exist at v24 (%d)", n)
	}

	// The FK chain the backfill reads: one member, one conversation,
	// three messages — two live (user + assistant) and one redacted.
	for _, stmt := range []string{
		`INSERT INTO users (id, login_name, password_hash, created_at, updated_at)
		 VALUES ('u1', 'u1', 'x', 't', 't')`,
		`INSERT INTO households (id, name, created_at, updated_at)
		 VALUES ('h1', 'H', 't', 't')`,
		`INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at)
		 VALUES ('m1', 'u1', 'h1', 'owner', 'active', 't', 't')`,
		`INSERT INTO ai_conversations (id, household_id, owner_user_id, title, created_at, updated_at)
		 VALUES ('c1', 'h1', 'u1', 'T', 't', 't')`,
		`INSERT INTO ai_messages (id, household_id, owner_user_id, conversation_id, seq, role, content, created_at)
		 VALUES ('msg-live-user', 'h1', 'u1', 'c1', 1, 'user', 'habit formation discussion', 't')`,
		`INSERT INTO ai_messages (id, household_id, owner_user_id, conversation_id, seq, role, content, created_at)
		 VALUES ('msg-live-assistant', 'h1', 'u1', 'c1', 2, 'assistant', 'the evidence says habit formation takes weeks', 't')`,
		`INSERT INTO ai_messages (id, household_id, owner_user_id, conversation_id, seq, role, content, redacted, created_at)
		 VALUES ('msg-redacted', 'h1', 'u1', 'c1', 3, 'user', 'a redacted line', 1, 't')`,
	} {
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}

	// One more version: the backfill indexes the live rows only.
	if _, err := provider.UpTo(ctx, 25); err != nil {
		t.Fatalf("migrate to v25: %v", err)
	}
	err = db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_message_fts`).Scan(&n)
	if err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Fatalf("ai_message_fts rows = %d, want 2 (the redacted line stays out)", n)
	}
	var found string
	err = db.QueryRowContext(ctx,
		`SELECT message_id FROM ai_message_fts WHERE message_id = 'msg-redacted'`).Scan(&found)
	if err == nil {
		t.Fatalf("the redacted message indexed: %q", found)
	}
	// The document corpus: every seeded claim, 1:1.
	err = db.QueryRowContext(ctx, `
		SELECT (SELECT COUNT(*) FROM ai_evidence_fts) = (SELECT COUNT(*) FROM ai_evidence_claims)
		  AND (SELECT COUNT(*) FROM ai_evidence_claims) > 0`).Scan(&n)
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("evidence FTS is not 1:1 with the claims (or the claims are empty)")
	}

	// FTS5 only: both virtual tables are fts5 (the FTS3/4 + vec
	// negatives live in fts5_test.go — the build-level guarantee).
	for _, table := range []string{"ai_message_fts", "ai_evidence_fts"} {
		var sql string
		err = db.QueryRowContext(ctx,
			`SELECT sql FROM sqlite_master WHERE name = ?`, table).Scan(&sql)
		if err != nil {
			t.Fatalf("%s: %v", table, err)
		}
		if !strings.Contains(sql, "fts5") {
			t.Errorf("%s is not an fts5 table: %q", table, sql)
		}
	}
}
