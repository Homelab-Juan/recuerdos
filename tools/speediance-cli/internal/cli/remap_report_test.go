package cli

import (
	"encoding/csv"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// remapFixture writes a map document with the given entries JSON into an
// absolute temp path (runCLI chdirs, so relative paths would not survive).
func remapFixture(t *testing.T, entries string) string {
	t.Helper()
	doc := `{"generated":"fixture","entries":` + entries + `}`
	p := filepath.Join(t.TempDir(), "exercise-map.json")
	if err := os.WriteFile(p, []byte(doc), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

type remapReportView struct {
	LibrarySource string `json:"library_source"`
	MapSource     string `json:"map_source"`
	Library       int    `json:"library"`
	Mapped        int    `json:"mapped"`
	Unmapped      int    `json:"unmapped"`
	Stale         int    `json:"stale"`
	Aliased       int    `json:"aliased"`
	Retired       int    `json:"retired"`
	Custom        int    `json:"custom"`
	Items         []struct {
		Section        string `json:"section"`
		SpeedianceName string `json:"speediance_name"`
		OpenGymID      string `json:"opengym_id"`
		Replacement    string `json:"replacement"`
		Note           string `json:"note"`
	} `json:"items"`
}

func TestRemapReportJSON(t *testing.T) {
	srv := fakeAPI(t)
	defer srv.Close()
	// The fake catalog is Chest Press (304) + Lateral Raise (465), tab
	// "Chest". The fixture map: Chest Press current, Lateral Raise stale
	// (unknown id), Phantom Row aliased (1019 -> 3841) and retired (not in
	// the library), Step Up custom and retired.
	mapPath := remapFixture(t, `[
		{"speediance_id":304,"speediance_name":"Chest Press","muscle":"Chest","opengym_id":"3244","opengym_name":"chest press","tier":"exact"},
		{"speediance_id":465,"speediance_name":"Lateral Raise","muscle":"Shoulders","opengym_id":"8888","tier":"near"},
		{"speediance_id":777,"speediance_name":"Phantom Row","muscle":"Back","opengym_id":"1019","opengym_name":"phantom row","tier":"alias"},
		{"speediance_id":888,"speediance_name":"Step Up","muscle":"Legs","tier":"custom"}
	]`)

	out, _, err := runCLI(t, srv.URL, "remap-report", "--map", mapPath, "--json")
	if err != nil {
		t.Fatal(err)
	}
	var rep remapReportView
	if err := json.Unmarshal([]byte(out), &rep); err != nil {
		t.Fatalf("report stdout not JSON: %v\n%s", err, out)
	}
	if !strings.Contains(rep.LibrarySource, "live") {
		t.Errorf("library_source = %q, want a live fetch", rep.LibrarySource)
	}
	if rep.MapSource != mapPath {
		t.Errorf("map_source = %q, want the --map path", rep.MapSource)
	}
	if rep.Library != 2 {
		t.Errorf("library = %d, want the fake catalog's 2 exercises", rep.Library)
	}
	if rep.Mapped != 3 || rep.Unmapped != 0 {
		t.Errorf("mapped/unmapped = %d/%d, want 3/0", rep.Mapped, rep.Unmapped)
	}
	if rep.Stale != 1 || rep.Aliased != 1 || rep.Retired != 2 || rep.Custom != 1 {
		t.Errorf("stale/aliased/retired/custom = %d/%d/%d/%d, want 1/1/2/1",
			rep.Stale, rep.Aliased, rep.Retired, rep.Custom)
	}
	has := func(name, section string) (string, bool) {
		for _, it := range rep.Items {
			if it.SpeedianceName == name && it.Section == section {
				return it.Replacement, true
			}
		}
		return "", false
	}
	if r, ok := has("Lateral Raise", "stale"); !ok || r != "" {
		t.Errorf("stale Lateral Raise = %q (%v), want an empty replacement", r, ok)
	}
	if r, ok := has("Phantom Row", "aliased"); !ok || r != "3841" {
		t.Errorf("aliased Phantom Row replacement = %q (%v), want 3841", r, ok)
	}
	if _, ok := has("Phantom Row", "retired"); !ok {
		t.Error("Phantom Row missing from retired")
	}
	if _, ok := has("Step Up", "custom"); !ok {
		t.Error("Step Up missing from custom")
	}
	if _, ok := has("Step Up", "retired"); !ok {
		t.Error("Step Up missing from retired")
	}
	if _, ok := has("Chest Press", "retired"); ok {
		t.Error("Chest Press is in the library — must not be retired")
	}
}

func TestRemapReportLibraryFileAndCSV(t *testing.T) {
	srv := fakeAPI(t)
	defer srv.Close()
	libPath := filepath.Join(t.TempDir(), "library.json")
	lib := []map[string]any{
		{"id": 1000, "name": "Brand New Move", "muscle": "Core", "tab": "Training"},
		{"id": 1001, "name": "Custom Tab Move", "muscle": "Legs", "tab": "Custom", "isCustom": true},
	}
	data, err := json.Marshal(lib)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(libPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	mapPath := remapFixture(t, `[]`)
	csvPath := filepath.Join(t.TempDir(), "remap-report.csv")

	out, errb, err := runCLI(t, srv.URL, "remap-report",
		"--library", libPath, "--map", mapPath, "--csv", csvPath, "--json")
	if err != nil {
		t.Fatal(err)
	}
	var rep remapReportView
	if err := json.Unmarshal([]byte(out), &rep); err != nil {
		t.Fatalf("report stdout not JSON: %v\n%s", err, out)
	}
	if rep.LibrarySource != libPath {
		t.Errorf("library_source = %q, want the dump path", rep.LibrarySource)
	}
	if rep.Unmapped != 2 || rep.Mapped != 0 {
		t.Errorf("unmapped/mapped = %d/%d, want 2/0", rep.Unmapped, rep.Mapped)
	}
	notes := map[string]string{}
	for _, it := range rep.Items {
		if it.Section != "unmapped" {
			t.Errorf("unexpected section %q for %q", it.Section, it.SpeedianceName)
		}
		notes[it.SpeedianceName] = it.Note
	}
	if notes["Custom Tab Move"] != "custom-tab exercise" {
		t.Errorf("custom-tab note = %q", notes["Custom Tab Move"])
	}
	if !strings.Contains(errb, "Wrote 2 report rows") {
		t.Errorf("stderr = %q, want the CSV write line", errb)
	}

	// The CSV artifact: the fixed header plus one row per report item.
	f, err := os.Open(csvPath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	rows, err := csv.NewReader(f).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1+len(rep.Items) {
		t.Errorf("CSV rows = %d, want %d (header + items)", len(rows), 1+len(rep.Items))
	}
	if len(rows) > 0 {
		for i, col := range remapCSVHeader {
			if rows[0][i] != col {
				t.Errorf("CSV header[%d] = %q, want %q", i, rows[0][i], col)
			}
		}
	}
}

func TestRemapReportHumanMode(t *testing.T) {
	srv := fakeAPI(t)
	defer srv.Close()
	libPath := filepath.Join(t.TempDir(), "library.json")
	data, _ := json.Marshal([]map[string]any{
		{"id": 1000, "name": "Brand New Move", "muscle": "Core", "tab": "Training"},
	})
	if err := os.WriteFile(libPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	mapPath := remapFixture(t, `[]`)

	out, errb, err := runCLI(t, srv.URL, "remap-report", "--library", libPath, "--map", mapPath)
	if err != nil {
		t.Fatal(err)
	}
	if out != "" {
		t.Errorf("stdout must stay parseable (empty without --json): %q", out)
	}
	if !strings.Contains(errb, "unmapped 1") || !strings.Contains(errb, "Brand New Move") {
		t.Errorf("stderr summary = %q", errb)
	}
}
