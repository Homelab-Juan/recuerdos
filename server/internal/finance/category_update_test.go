package finance

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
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
