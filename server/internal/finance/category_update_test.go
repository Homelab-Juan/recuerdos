package finance

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"testing"
)

func boolPtr(b bool) *bool { return &b }

// UpdateCategory renames, re-kinds, archives and unarchives under
// revision checks. archive is tri-state: omitted (nil) leaves the
// archived state untouched, true archives, false unarchives.
func TestUpdateCategoryRenameKindArchiveUnarchive(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	cat, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "Food & drink", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}

	// Rename + kind change in one revision-checked update.
	newName, newKind := "Groceries & drink", KindBoth
	upd, err := w.svc.UpdateCategory(ctx, w.alice, cat.ID, UpdateCategoryInput{
		Name: &newName, Kind: &newKind, ExpectedRevision: cat.Revision,
	})
	if err != nil {
		t.Fatal(err)
	}
	if upd.Name != newName || upd.Kind != KindBoth || upd.Revision != cat.Revision+1 || upd.ArchivedAt != nil {
		t.Fatalf("rename/rekind: %+v", upd)
	}

	// Stale revision is an explicit conflict, not last-write-wins.
	if _, err := w.svc.UpdateCategory(ctx, w.alice, cat.ID, UpdateCategoryInput{
		Name: &newName, ExpectedRevision: cat.Revision,
	}); !errors.Is(err, ErrRevisionConflict) {
		t.Fatalf("stale revision: %v", err)
	}

	// Invalid kind is validation, and changes nothing.
	badKind := "sometimes"
	if _, err := w.svc.UpdateCategory(ctx, w.alice, cat.ID, UpdateCategoryInput{
		Kind: &badKind, ExpectedRevision: upd.Revision,
	}); !errors.Is(err, ErrValidation) {
		t.Fatalf("bad kind: %v", err)
	}

	// Archive, then archive again -> invalid state.
	arch, err := w.svc.UpdateCategory(ctx, w.alice, cat.ID, UpdateCategoryInput{
		Archive: boolPtr(true), ExpectedRevision: upd.Revision,
	})
	if err != nil {
		t.Fatal(err)
	}
	if arch.ArchivedAt == nil {
		t.Fatalf("archive did not set archivedAt: %+v", arch)
	}
	if _, err := w.svc.UpdateCategory(ctx, w.alice, cat.ID, UpdateCategoryInput{
		Archive: boolPtr(true), ExpectedRevision: arch.Revision,
	}); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("double archive: %v", err)
	}

	// Renaming while archived (archive omitted) keeps it archived.
	renamed := "Groceries"
	still, err := w.svc.UpdateCategory(ctx, w.alice, cat.ID, UpdateCategoryInput{
		Name: &renamed, ExpectedRevision: arch.Revision,
	})
	if err != nil {
		t.Fatal(err)
	}
	if still.Name != renamed || still.ArchivedAt == nil {
		t.Fatalf("rename while archived: %+v", still)
	}

	// Unarchive clears archivedAt.
	back, err := w.svc.UpdateCategory(ctx, w.alice, cat.ID, UpdateCategoryInput{
		Archive: boolPtr(false), ExpectedRevision: still.Revision,
	})
	if err != nil {
		t.Fatal(err)
	}
	if back.ArchivedAt != nil || back.Name != renamed || back.Kind != KindBoth {
		t.Fatalf("unarchive: %+v", back)
	}

	// Unarchiving an active category is invalid state.
	if _, err := w.svc.UpdateCategory(ctx, w.alice, cat.ID, UpdateCategoryInput{
		Archive: boolPtr(false), ExpectedRevision: back.Revision,
	}); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("double unarchive: %v", err)
	}
}

// DeleteCategory hard-deletes only an archived category that no
// transaction references, under revision checks.
func TestDeleteCategoryRequiresArchivedAndUnused(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared})

	used, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "Used cat", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}
	mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnExpense, AmountMinor: -100, TransactionDate: "2026-05-01",
		CategoryID: used.ID,
	})
	unused, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "Unused cat", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}

	// Active categories cannot be deleted (archive first).
	if _, err := w.svc.DeleteCategory(ctx, w.alice, unused.ID, unused.Revision); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("delete active: %v", err)
	}

	// Archive both.
	usedArch, err := w.svc.UpdateCategory(ctx, w.alice, used.ID, UpdateCategoryInput{
		Archive: boolPtr(true), ExpectedRevision: used.Revision,
	})
	if err != nil {
		t.Fatal(err)
	}
	unusedArch, err := w.svc.UpdateCategory(ctx, w.alice, unused.ID, UpdateCategoryInput{
		Archive: boolPtr(true), ExpectedRevision: unused.Revision,
	})
	if err != nil {
		t.Fatal(err)
	}

	// Referenced category: delete refused, category survives.
	if _, err := w.svc.DeleteCategory(ctx, w.alice, used.ID, usedArch.Revision); !errors.Is(err, ErrCategoryInUse) {
		t.Fatalf("delete used: %v", err)
	}

	// Stale revision conflicts (and must not deadlock or delete).
	if _, err := w.svc.DeleteCategory(ctx, w.alice, unused.ID, unused.Revision); !errors.Is(err, ErrRevisionConflict) {
		t.Fatalf("delete stale revision: %v", err)
	}

	// Archived + unused + current revision: deleted and gone.
	deleted, err := w.svc.DeleteCategory(ctx, w.alice, unused.ID, unusedArch.Revision)
	if err != nil {
		t.Fatal(err)
	}
	if deleted.ID != unused.ID || deleted.ArchivedAt == nil {
		t.Fatalf("deleted row: %+v", deleted)
	}
	cats, err := w.svc.ListCategories(ctx, w.alice)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range cats {
		if c.ID == unused.ID {
			t.Fatalf("deleted category still listed: %+v", c)
		}
	}
	if _, err := w.svc.UpdateCategory(ctx, w.alice, unused.ID, UpdateCategoryInput{
		Name: &unused.Name, ExpectedRevision: deleted.Revision,
	}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("update deleted: %v", err)
	}
	// Double delete is not-found, never a silent success.
	if _, err := w.svc.DeleteCategory(ctx, w.alice, unused.ID, deleted.Revision); !errors.Is(err, ErrNotFound) {
		t.Fatalf("double delete: %v", err)
	}
	// The used category is untouched by all of the above.
	foundUsed := false
	for _, c := range cats {
		if c.ID == used.ID && c.ArchivedAt != nil {
			foundUsed = true
		}
	}
	if !foundUsed {
		t.Fatal("used archived category should still exist")
	}
}

// The HTTP wire shape: DELETE with expectedRevision; in-use categories
// get 409 category_in_use, unused archived ones delete cleanly.
func TestDeleteCategoryHTTP(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aliceLogin, alicePW)
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared})
	used, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "HTTP used", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}
	mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnExpense, AmountMinor: -100, TransactionDate: "2026-05-01",
		CategoryID: used.ID,
	})
	unused, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "HTTP unused", Kind: KindIncome})
	if err != nil {
		t.Fatal(err)
	}
	archive := func(id string, rev int64) {
		t.Helper()
		rec := httpDo(t, w.handler, "PATCH", "/api/v1/finance/categories/"+id,
			`{"archive":true,"expectedRevision":`+strconv.FormatInt(rev, 10)+`}`, aliceCookie, aliceCSRF, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("archive %s: %d %s", id, rec.Code, rec.Body)
		}
	}
	archive(used.ID, used.Revision)
	archive(unused.ID, unused.Revision)

	// In-use -> 409 category_in_use.
	rec := httpDo(t, w.handler, "DELETE", "/api/v1/finance/categories/"+used.ID,
		`{"expectedRevision":2}`, aliceCookie, aliceCSRF, "")
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "category_in_use") {
		t.Fatalf("delete used over HTTP: %d %s", rec.Code, rec.Body)
	}

	// Missing CSRF -> 403 (mutation gates intact on DELETE too).
	rec = httpDo(t, w.handler, "DELETE", "/api/v1/finance/categories/"+unused.ID,
		`{"expectedRevision":2}`, aliceCookie, "", "")
	if rec.Code != http.StatusForbidden {
		t.Fatalf("delete without CSRF: %d %s", rec.Code, rec.Body)
	}

	// Unused archived -> 200 with the deleted DTO.
	rec = httpDo(t, w.handler, "DELETE", "/api/v1/finance/categories/"+unused.ID,
		`{"expectedRevision":2}`, aliceCookie, aliceCSRF, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete unused over HTTP: %d %s", rec.Code, rec.Body)
	}
	var body struct {
		ID         string  `json:"id"`
		ArchivedAt *string `json:"archivedAt"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.ID != unused.ID || body.ArchivedAt == nil {
		t.Fatalf("deleted DTO: %+v body=%s", body, rec.Body)
	}
}

// The HTTP wire shape carries the same tri-state: archive:false in JSON
// unarchives, while an omitted archive field leaves state untouched.
func TestUpdateCategoryHTTPArchiveTriState(t *testing.T) {
	w := newWorld(t)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aliceLogin, alicePW)
	cat, err := w.svc.CreateCategory(context.Background(), w.alice, CreateCategoryInput{Name: "Transport", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}
	path := "/api/v1/finance/categories/" + cat.ID

	// archive:false on an active category -> 409 invalid_state.
	rec := httpDo(t, w.handler, "PATCH", path, `{"archive":false,"expectedRevision":1}`, aliceCookie, aliceCSRF, "")
	if rec.Code != http.StatusConflict {
		t.Fatalf("unarchive active: %d %s", rec.Code, rec.Body)
	}

	// Archive it, then unarchive over HTTP.
	rec = httpDo(t, w.handler, "PATCH", path, `{"archive":true,"expectedRevision":1}`, aliceCookie, aliceCSRF, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("archive: %d %s", rec.Code, rec.Body)
	}
	rec = httpDo(t, w.handler, "PATCH", path, `{"archive":false,"expectedRevision":2}`, aliceCookie, aliceCSRF, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("unarchive: %d %s", rec.Code, rec.Body)
	}
	var body struct {
		ArchivedAt *string `json:"archivedAt"`
		Kind       string  `json:"kind"`
		Revision   int64   `json:"revision"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.ArchivedAt != nil || body.Kind != KindExpense || body.Revision != 3 {
		t.Fatalf("unarchived DTO: %+v", body)
	}
	// archivedAt must be present-and-null (not omitted): the client's
	// persisted-collection merge does not clear stale fields for
	// absent keys on unarchive.
	if !strings.Contains(rec.Body.String(), `"archivedAt":null`) {
		t.Fatalf("archivedAt not explicit null: %s", rec.Body)
	}

	// Rename + re-kind over HTTP with archive omitted.
	rec = httpDo(t, w.handler, "PATCH", path, `{"name":"Travel","kind":"both","expectedRevision":3}`, aliceCookie, aliceCSRF, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("rename/rekind: %d %s", rec.Code, rec.Body)
	}
	var renamed struct {
		Name       string  `json:"name"`
		Kind       string  `json:"kind"`
		ArchivedAt *string `json:"archivedAt"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &renamed); err != nil {
		t.Fatal(err)
	}
	if renamed.Name != "Travel" || renamed.Kind != KindBoth || renamed.ArchivedAt != nil {
		t.Fatalf("renamed DTO: %+v", renamed)
	}
}

// No seeded defaults (owner decision 2026-12-13): a fresh household
// starts with zero categories, and deleting the last one leaves the
// list empty — listing again must not resurrect defaults.
func TestCategoriesAreNotSeededAndDoNotResurrect(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	for i := 0; i < 2; i++ {
		cats, err := w.svc.ListCategories(ctx, w.alice)
		if err != nil {
			t.Fatal(err)
		}
		if len(cats) != 0 {
			t.Fatalf("list %d: fresh household has %d categories, want 0: %+v", i, len(cats), cats)
		}
	}
	cat, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "Only one", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}
	arch, err := w.svc.UpdateCategory(ctx, w.alice, cat.ID, UpdateCategoryInput{
		Archive: boolPtr(true), ExpectedRevision: cat.Revision,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.svc.DeleteCategory(ctx, w.alice, cat.ID, arch.Revision); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		cats, err := w.svc.ListCategories(ctx, w.bob)
		if err != nil {
			t.Fatal(err)
		}
		if len(cats) != 0 {
			t.Fatalf("list %d after deleting the only category: %d resurrected: %+v", i, len(cats), cats)
		}
	}
}
