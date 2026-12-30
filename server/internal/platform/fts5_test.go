package platform

import (
	"context"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
)

// M0 (ADR 0027 D3 / ADR 0028 §2): the pinned pure-Go SQLite driver must
// ship FTS5, and must not ship FTS3/FTS4. The harness retrieval milestones
// build on FTS5 only; embeddings/vector search stay unimported/unapproved.
func TestSQLiteFTS5Available(t *testing.T) {
	db, err := OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()

	rows, err := db.QueryContext(ctx, `PRAGMA compile_options`)
	if err != nil {
		t.Fatalf("compile_options: %v", err)
	}
	defer rows.Close()
	var hasFTS5, hasFTS3, hasFTS4 bool
	for rows.Next() {
		var opt string
		if err := rows.Scan(&opt); err != nil {
			t.Fatal(err)
		}
		switch opt {
		case "ENABLE_FTS5":
			hasFTS5 = true
		case "ENABLE_FTS3":
			hasFTS3 = true
		case "ENABLE_FTS4":
			hasFTS4 = true
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if !hasFTS5 {
		t.Fatal("SQLite build lacks ENABLE_FTS5")
	}
	if hasFTS3 || hasFTS4 {
		t.Fatalf("SQLite build unexpectedly enables FTS3/FTS4 (fts3=%v fts4=%v)", hasFTS3, hasFTS4)
	}

	if _, err := db.ExecContext(ctx, `CREATE VIRTUAL TABLE notes_fts USING fts5(content, tokenize='unicode61')`); err != nil {
		t.Fatalf("create fts5 table: %v", err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO notes_fts(content) VALUES ('training split push day')`); err != nil {
		t.Fatalf("insert fts5 row: %v", err)
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM notes_fts WHERE notes_fts MATCH 'split'`).Scan(&count); err != nil {
		t.Fatalf("fts5 match: %v", err)
	}
	if count != 1 {
		t.Fatalf("fts5 match count = %d, want 1", count)
	}

	for _, mod := range []string{"fts3", "fts4"} {
		if _, err := db.ExecContext(ctx, `CREATE VIRTUAL TABLE bad_`+mod+` USING `+mod+`(content)`); err == nil {
			t.Fatalf("%s module unexpectedly available", mod)
		} else if !strings.Contains(strings.ToLower(err.Error()), "no such module") {
			t.Fatalf("unexpected %s error: %v", mod, err)
		}
	}
}

// TestSQLiteVecPackageNotImported enforces the M0/ADR 0027/0028 boundary:
// vector search is not approved and modernc.org/sqlite/vec must stay
// unimported across the server module. Walk every Go file (including tests)
// and reject any import of the vec package.
func TestSQLiteVecPackageNotImported(t *testing.T) {
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("cannot locate test file")
	}
	root := filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
	fset := token.NewFileSet()
	var offenders []string
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			name := d.Name()
			if name == ".git" || name == "vendor" || name == "node_modules" || name == "bin" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") {
			return nil
		}
		f, err := parser.ParseFile(fset, path, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}
		for _, imp := range f.Imports {
			p, err := strconv.Unquote(imp.Path.Value)
			if err != nil {
				return err
			}
			if p == "modernc.org/sqlite/vec" || strings.HasPrefix(p, "modernc.org/sqlite/vec/") {
				rel, _ := filepath.Rel(root, path)
				offenders = append(offenders, rel+" imports "+p)
			}
		}
		return nil
	})
	if err != nil {
		if os.IsNotExist(err) {
			t.Fatalf("walk server module: %v", err)
		}
		t.Fatalf("walk server module: %v", err)
	}
	if len(offenders) > 0 {
		t.Fatalf("modernc.org/sqlite/vec must remain unimported, found: %v", offenders)
	}
}
