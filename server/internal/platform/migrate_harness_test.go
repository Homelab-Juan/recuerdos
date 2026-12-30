package platform

import (
	"context"
	"io/fs"
	"testing"

	"github.com/pressly/goose/v3"
)

// ADR 0027 M1a: the harness transcript plane travels with the rest of the
// migrations — Up creates the six owner-scoped tables, Down drops them,
// and the round trip keeps the database honest in both directions.
func TestMigrateHarnessUpDown(t *testing.T) {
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
	columnExists := func(table, column string) bool {
		var found string
		err := db.QueryRowContext(ctx,
			`SELECT name FROM pragma_table_info(?) WHERE name = ?`, table, column).Scan(&found)
		return err == nil
	}

	// Up to v17 (the coach record): none of the harness tables exist yet.
	if _, err := provider.UpTo(ctx, 17); err != nil {
		t.Fatalf("migrate to v17: %v", err)
	}
	for _, table := range []string{
		"ai_conversations", "ai_messages", "ai_runs",
		"ai_run_events", "ai_tool_calls", "ai_context_snapshots",
	} {
		if tableExists(table) {
			t.Fatalf("%s should not exist at v17", table)
		}
	}

	// One more version: the six tables appear with the columns the store
	// writes. The FKs land on household_memberships / ai_conversations /
	// ai_messages, so the owner scope must exist first.
	if _, err := provider.UpTo(ctx, 18); err != nil {
		t.Fatalf("migrate to v18: %v", err)
	}
	for _, table := range []string{
		"ai_conversations", "ai_messages", "ai_runs",
		"ai_run_events", "ai_tool_calls", "ai_context_snapshots",
	} {
		if !tableExists(table) {
			t.Fatalf("%s should exist at v18", table)
		}
	}
	required := map[string][]string{
		"ai_conversations":     {"household_id", "owner_user_id", "title", "created_at", "updated_at", "deleted_at"},
		"ai_messages":          {"household_id", "owner_user_id", "conversation_id", "seq", "role", "content", "source_refs", "redacted", "invalidated_at", "created_at"},
		"ai_runs":              {"household_id", "owner_user_id", "conversation_id", "user_message_id", "status", "provider_class", "model_id", "idem_key", "idem_fingerprint", "started_at", "finished_at", "cancel_requested_at", "failure_class", "failure_detail", "last_seq", "created_at", "updated_at"},
		"ai_run_events":        {"run_id", "household_id", "owner_user_id", "seq", "event_type", "event_key", "payload", "payload_ref", "created_at"},
		"ai_tool_calls":        {"run_id", "household_id", "owner_user_id", "seq", "tool_name", "domain", "args", "result", "status", "result_ref", "created_at", "updated_at"},
		"ai_context_snapshots": {"id", "run_id", "household_id", "owner_user_id", "refs", "state", "revalidated_at", "retracted_at", "retraction_reason", "created_at"},
	}
	for table, columns := range required {
		for _, column := range columns {
			if !columnExists(table, column) {
				t.Fatalf("column %s missing from %s", column, table)
			}
		}
	}

	// The owner scope exists; a full transcript row chain inserts under it.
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
	inserts := []struct {
		label string
		sql   string
	}{
		{"ai_conversations", `INSERT INTO ai_conversations (id, household_id, owner_user_id, title, created_at, updated_at)
		      VALUES ('c1', 'h1', 'u1', 'Week review', 't', 't')`},
		{"ai_messages", `INSERT INTO ai_messages (id, household_id, owner_user_id, conversation_id, seq, role, content, created_at)
		      VALUES ('msg1', 'h1', 'u1', 'c1', 1, 'user', 'how was my week?', 't')`},
		{"ai_runs", `INSERT INTO ai_runs (id, household_id, owner_user_id, conversation_id, user_message_id, status, created_at, updated_at)
		      VALUES ('r1', 'h1', 'u1', 'c1', 'msg1', 'running', 't', 't')`},
		{"ai_run_events (unkeyed)", `INSERT INTO ai_run_events (run_id, household_id, owner_user_id, seq, event_type, payload, created_at)
		      VALUES ('r1', 'h1', 'u1', 1, 'run.started', '{}', 't')`},
		{"ai_run_events (keyed)", `INSERT INTO ai_run_events (run_id, household_id, owner_user_id, seq, event_type, event_key, payload, created_at)
		      VALUES ('r1', 'h1', 'u1', 2, 'run.finished', 'run.finished', '{}', 't')`},
		{"ai_tool_calls", `INSERT INTO ai_tool_calls (run_id, household_id, owner_user_id, seq, tool_name, domain, args, result, status, created_at, updated_at)
		      VALUES ('r1', 'h1', 'u1', 1, 'weekly_summary', 'training', '{}', '{}', 'ok', 't', 't')`},
		{"ai_context_snapshots", `INSERT INTO ai_context_snapshots (id, run_id, household_id, owner_user_id, refs, state, created_at)
		      VALUES ('snap1', 'r1', 'h1', 'u1', '[{"kind":"message","id":"msg1","hash":"x"}]', 'valid', 't')`},
	}
	for _, ins := range inserts {
		if _, err := db.ExecContext(ctx, ins.sql); err != nil {
			t.Fatalf("insert into %s: %v", ins.label, err)
		}
	}

	// Keyed-event dedup is enforced at the storage level: a second keyed
	// event with the same key for the same run is a constraint violation,
	// while unkeyed events (NULL key) repeat freely.
	if _, err := db.ExecContext(ctx,
		`INSERT INTO ai_run_events (run_id, household_id, owner_user_id, seq, event_type, event_key, payload, created_at)
		      VALUES ('r1', 'h1', 'u1', 3, 'run.finished', 'run.finished', '{}', 't')`); err == nil {
		t.Fatal("duplicate keyed event should violate UNIQUE (run_id, event_key)")
	}
	if _, err := db.ExecContext(ctx,
		`INSERT INTO ai_run_events (run_id, household_id, owner_user_id, seq, event_type, payload, created_at)
		      VALUES ('r1', 'h1', 'u1', 3, 'message.delta', '{"text":"a"}', 't')`); err != nil {
		t.Fatalf("unkeyed event insert: %v", err)
	}
	if _, err := db.ExecContext(ctx,
		`INSERT INTO ai_run_events (run_id, household_id, owner_user_id, seq, event_type, payload, created_at)
		      VALUES ('r1', 'h1', 'u1', 4, 'message.delta', '{"text":"b"}', 't')`); err != nil {
		t.Fatalf("second unkeyed event insert: %v", err)
	}

	// Down again: the tables go with them.
	if _, err := provider.DownTo(ctx, 17); err != nil {
		t.Fatalf("down to v17: %v", err)
	}
	for _, table := range []string{
		"ai_conversations", "ai_messages", "ai_runs",
		"ai_run_events", "ai_tool_calls", "ai_context_snapshots",
	} {
		if tableExists(table) {
			t.Fatalf("%s should be gone after Down", table)
		}
	}

	// Up once more, and the platform's own Migrate is idempotent on top.
	if _, err := provider.UpTo(ctx, 18); err != nil {
		t.Fatalf("migrate to v18 again: %v", err)
	}
	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("Migrate on top: %v", err)
	}
	if !tableExists("ai_conversations") {
		t.Fatal("ai_conversations should exist after the second Up")
	}
}
