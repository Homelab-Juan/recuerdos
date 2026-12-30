package opengym

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// loadMappingDoc writes a map document and loads it through the real loader —
// the byName index and the null-id exclusion are the loader's job, not the
// fixture's.
func loadMappingDoc(t *testing.T, entries []MapEntry) *Mapping {
	t.Helper()
	doc := map[string]any{"generated": "test", "entries": entries}
	data, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(t.TempDir(), "exercise-map.json")
	if err := os.WriteFile(p, data, 0o600); err != nil {
		t.Fatal(err)
	}
	m, err := LoadMapping(p)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func loadTestIDs(t *testing.T, ids []string, aliases map[string]string) *CatalogueIDs {
	t.Helper()
	doc := map[string]any{"generated": "test", "ids": ids, "aliases": aliases}
	data, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(t.TempDir(), "catalogue-ids.json")
	if err := os.WriteFile(p, data, 0o600); err != nil {
		t.Fatal(err)
	}
	c, err := LoadCatalogueIDs(p)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func sectionItems(rep *RemapReport, section string) []ReportItem {
	var out []ReportItem
	for _, it := range rep.Items {
		if it.Section == section {
			out = append(out, it)
		}
	}
	return out
}

func TestBuildRemapReportSections(t *testing.T) {
	m := loadMappingDoc(t, []MapEntry{
		{SpeedianceID: 304, SpeedianceName: "Chest Press", Muscle: "Chest",
			OpenGymID: json.RawMessage(`"3244"`), OpenGymName: "chest press", Tier: TierExact},
		{SpeedianceID: 465, SpeedianceName: "Lateral Raise", Muscle: "Shoulders",
			OpenGymID: json.RawMessage(`8888`), Tier: TierNear}, // stale: unknown id
		{SpeedianceID: 777, SpeedianceName: "Phantom Row", Muscle: "Back",
			OpenGymID: json.RawMessage(`"1019"`), OpenGymName: "phantom row", Tier: TierAlias},
		{SpeedianceID: 888, SpeedianceName: "Step Up", Muscle: "Legs", Tier: TierCustom},
		{SpeedianceID: 999, SpeedianceName: "Zero Pad", Muscle: "Chest",
			OpenGymID: json.RawMessage(`25`), OpenGymName: "zero pad", Tier: TierExact},
	})
	lib := []LibraryExercise{
		{ID: 304, Name: "Chest Press", Muscle: "Chest", Tab: "Chest"},
		{ID: 465, Name: " Lateral Raise ", Muscle: "Shoulders", Tab: "Chest"}, // trimmed/case key
		{ID: 1000, Name: "Brand New Move", Muscle: "Core", Tab: "Training"},
		{ID: 1001, Name: "Custom Tab Move", Muscle: "Legs", Tab: "Custom", IsCustom: true},
	}
	ids := loadTestIDs(t, []string{"3244", "0025"}, map[string]string{"1019": "3841"})

	rep := BuildRemapReport(m, lib, ids, "2026-12-30", "test-library", "test-map")

	if rep.Mapped != 4 {
		t.Errorf("mapped = %d, want 4 (the four id-carrying entries)", rep.Mapped)
	}
	// unmapped: exactly the two library names the map does not know, in name
	// order, with the custom-tab note on the custom one.
	if rep.Unmapped != 2 {
		t.Errorf("unmapped = %d, want 2", rep.Unmapped)
	}
	un := sectionItems(rep, SectionUnmapped)
	if len(un) != 2 || un[0].SpeedianceName != "Brand New Move" || un[1].SpeedianceName != "Custom Tab Move" {
		t.Errorf("unmapped items = %+v", un)
	}
	if un[1].Note != "custom-tab exercise" {
		t.Errorf("custom-tab note = %q", un[1].Note)
	}
	// stale: the unknown id, normalized (an integer id renders as the
	// catalogue spells it — 8888 stays "8888"; Zero Pad's 25 pads to "0025",
	// a current id, so it is NOT stale).
	if rep.Stale != 1 {
		t.Errorf("stale = %d, want 1 (Zero Pad's padded id must not be stale)", rep.Stale)
	}
	st := sectionItems(rep, SectionStale)
	if len(st) != 1 || st[0].SpeedianceName != "Lateral Raise" || st[0].OpenGymID != "8888" {
		t.Errorf("stale items = %+v", st)
	}
	// aliased: the catalogue's replacement rides the row.
	ali := sectionItems(rep, SectionAliased)
	if len(ali) != 1 || ali[0].SpeedianceName != "Phantom Row" || ali[0].Replacement != "3841" {
		t.Errorf("aliased items = %+v", ali)
	}
	// retired: map entries whose name left the library — Phantom Row,
	// Step Up, Zero Pad. Lateral Raise matches through the trimmed key and
	// is not retired.
	if rep.Retired != 3 {
		t.Errorf("retired = %d, want 3", rep.Retired)
	}
	retired := map[string]bool{}
	for _, it := range sectionItems(rep, SectionRetired) {
		retired[it.SpeedianceName] = true
	}
	for _, want := range []string{"Phantom Row", "Step Up", "Zero Pad"} {
		if !retired[want] {
			t.Errorf("retired missing %q: %+v", want, sectionItems(rep, SectionRetired))
		}
	}
	// custom: the null-id entry.
	if rep.Custom != 1 {
		t.Errorf("custom = %d, want 1", rep.Custom)
	}
	cu := sectionItems(rep, SectionCustom)
	if len(cu) != 1 || cu[0].SpeedianceName != "Step Up" {
		t.Errorf("custom items = %+v", cu)
	}
	// Stable order: unmapped first, custom last (ReportSections order).
	if len(rep.Items) == 0 || rep.Items[0].Section != SectionUnmapped {
		t.Errorf("first section = %v, want unmapped", rep.Items[0].Section)
	}
	if last := rep.Items[len(rep.Items)-1].Section; last != SectionCustom {
		t.Errorf("last section = %s, want custom", last)
	}
}

func TestBuildRemapReportNilMapping(t *testing.T) {
	// A nil mapping must not panic; every library name is unmapped.
	rep := BuildRemapReport(nil, []LibraryExercise{{ID: 1, Name: "X"}}, nil, "g", "l", "m")
	if rep.Mapped != 0 || rep.Unmapped != 1 {
		t.Errorf("report = %+v, want mapped 0 / unmapped 1", rep)
	}
}

func TestLoadCatalogueIDsEmbedded(t *testing.T) {
	c, err := LoadCatalogueIDs("")
	if err != nil {
		t.Fatal(err)
	}
	if len(c.IDs) < 5000 {
		t.Errorf("embedded ids = %d, want the full catalogue", len(c.IDs))
	}
	if len(c.Aliases) == 0 {
		t.Error("embedded alias table is empty")
	}
	if !c.HasID("3244") {
		t.Error(`current catalogue id "3244" missing from the embedded set`)
	}
	if r, ok := c.Replacement("1019"); !ok || r != "3841" {
		t.Errorf("replacement for alias 1019 = %q (%v), want 3841 (true)", r, ok)
	}
}

// TestCatalogueIDsTrackServerCatalogue pins the embedded id set against the
// server's openGym catalogue — the render source of truth the map targets.
// A standalone checkout of the CLI fork has no server/ beside it; that
// absence is expected, not drift.
func TestCatalogueIDsTrackServerCatalogue(t *testing.T) {
	embedded, err := LoadCatalogueIDs("")
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join("..", "..", "..", "..", "server", "internal", "opengym", "catalogue.json")
	if _, err := os.Stat(p); err != nil {
		t.Skipf("server catalogue not present (%v) — drift check needs the monorepo", err)
	}
	data, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Exercises []struct {
			ID string `json:"id"`
		} `json:"exercises"`
		Aliases map[string]string `json:"aliases"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatal(err)
	}
	inServer := make(map[string]bool, len(doc.Exercises))
	for _, e := range doc.Exercises {
		inServer[e.ID] = true
	}
	if len(inServer) != len(embedded.IDs) {
		t.Errorf("embedded id count %d != server catalogue %d — regenerate catalogue-ids.json",
			len(embedded.IDs), len(inServer))
	}
	for _, id := range embedded.IDs {
		if !inServer[id] {
			t.Errorf("embedded id %q not in the server catalogue — regenerate catalogue-ids.json", id)
		}
	}
	if len(doc.Aliases) != len(embedded.Aliases) {
		t.Errorf("embedded alias count %d != server %d — regenerate catalogue-ids.json",
			len(embedded.Aliases), len(doc.Aliases))
	}
	for k, v := range doc.Aliases {
		if embedded.Aliases[k] != v {
			t.Errorf("alias %s = %q, want %q — regenerate catalogue-ids.json", k, embedded.Aliases[k], v)
		}
	}
}
