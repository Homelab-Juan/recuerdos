package cli

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOpengymExportToStdout(t *testing.T) {
	srv := fakeAPI(t)
	defer srv.Close()
	out, errOut, err := runCLI(t, srv.URL, "opengym-export")
	if err != nil {
		t.Fatal(err)
	}
	wantHeader := "date,start_time,end_time,workout,workout_note,exercise,exercise_id,body_part,set,set_type,weight,unit,reps,distance_km,seconds,resistance_level,set_note\n"
	if !strings.HasPrefix(out, wantHeader) {
		t.Errorf("stdout is not the openGym CSV:\n%s", out)
	}
	if !strings.Contains(out, "Upper Body") || !strings.Contains(out, ",Row,") || !strings.Contains(out, "speediance:123") {
		t.Errorf("row content wrong:\n%s", out)
	}
	if !strings.Contains(errOut, "opengym-export:") || !strings.Contains(errOut, "1 row(s)") {
		t.Errorf("report missing from stderr:\n%s", errOut)
	}
}

func TestOpengymExportToFile(t *testing.T) {
	srv := fakeAPI(t)
	defer srv.Close()
	path := filepath.Join(t.TempDir(), "history.csv")
	out, _, err := runCLI(t, srv.URL, "opengym-export", "--out", path)
	if err != nil {
		t.Fatal(err)
	}
	data, rerr := os.ReadFile(path)
	if rerr != nil {
		t.Fatal(rerr)
	}
	body := string(data)
	if !strings.Contains(body, "Upper Body") || !strings.Contains(body, "speediance:123") {
		t.Errorf("file content wrong:\n%s", body)
	}
	if strings.Contains(out, "Upper Body") {
		t.Errorf("CSV went to stdout instead of the file:\n%s", out)
	}
}

// TestOpengymExportDryRunWritesNoFile is the negative guard: --dry-run
// reports but never creates the output file.
func TestOpengymExportDryRunWritesNoFile(t *testing.T) {
	srv := fakeAPI(t)
	defer srv.Close()
	path := filepath.Join(t.TempDir(), "never.csv")
	_, errOut, err := runCLI(t, srv.URL, "opengym-export", "--dry-run", "--out", path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(errOut, "dry run, nothing written") {
		t.Errorf("report missing dry-run state:\n%s", errOut)
	}
	if _, serr := os.Stat(path); !os.IsNotExist(serr) {
		t.Errorf("dry run wrote %s", path)
	}
}

// TestOpengymExportCsvCarriesNoSecrets is the negative guard: neither
// credential nor session token reaches the CSV (CLAWHUB_STANDARDS §3).
func TestOpengymExportCsvCarriesNoSecrets(t *testing.T) {
	srv := fakeAPI(t)
	defer srv.Close()
	path := filepath.Join(t.TempDir(), "h.csv")
	_, _, err := runCLI(t, srv.URL, "opengym-export", "--out", path)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(path)
	body := string(data)
	for _, secret := range []string{"e@example.com", "pw", `"T"`} {
		if strings.Contains(body, secret) {
			t.Errorf("CSV carries the secret %q:\n%s", secret, body)
		}
	}
}

func TestOpengymExportUnitFlag(t *testing.T) {
	srv := fakeAPI(t)
	defer srv.Close()
	_, _, err := runCLI(t, srv.URL, "opengym-export", "--unit", "stone")
	if err == nil || !strings.Contains(err.Error(), "--unit must be kg or lbs") {
		t.Errorf("bad unit: err=%v", err)
	}
	out, _, err := runCLI(t, srv.URL, "opengym-export", "--unit", "lbs")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, ",lbs,") {
		t.Errorf("unit cell wrong (the `unit` column must carry lbs):\n%s", out)
	}
}

func TestOpengymExportMapOverride(t *testing.T) {
	srv := fakeAPI(t)
	defer srv.Close()
	mapPath := filepath.Join(t.TempDir(), "map.json")
	doc := `{"entries":[{"speediance_name":"Row","opengym_id":"0777","opengym_name":"row (mapped)","muscle":"Back","tier":"exact"}]}`
	if err := os.WriteFile(mapPath, []byte(doc), 0o600); err != nil {
		t.Fatal(err)
	}
	out, _, err := runCLI(t, srv.URL, "opengym-export", "--map", mapPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, "0777") || !strings.Contains(out, "row (mapped)") || !strings.Contains(out, ",Back,") {
		t.Errorf("map override not applied:\n%s", out)
	}
}

func TestOpengymExportRangeFlags(t *testing.T) {
	srv := fakeAPI(t)
	defer srv.Close()
	_, _, err := runCLI(t, srv.URL, "opengym-export", "--from", "2024-06-01")
	if err == nil || !strings.Contains(err.Error(), "--from and --to must be provided together") {
		t.Errorf("--from without --to: err=%v", err)
	}
	out, _, err := runCLI(t, srv.URL, "opengym-export", "--from", "2024-06-01", "--to", "2024-06-30")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, "Upper Body") {
		t.Errorf("range export wrong:\n%s", out)
	}
}
