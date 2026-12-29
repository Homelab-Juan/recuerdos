package cli

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSlugPlanName(t *testing.T) {
	if got := slugPlanName("  Push / Day (v2)  "); got != "Push-Day-v2" {
		t.Fatalf("slug wrong: %q", got)
	}
	if got := slugPlanName(""); got != "plan" {
		t.Fatalf("empty slug wrong: %q", got)
	}
	if got := slugPlanName("  "); got != "plan" {
		t.Fatalf("blank slug wrong: %q", got)
	}
}

// TestOpengymPlanEngineReadsEngineDocument: --engine reads the document
// from the Recuerdos engine (ADR 0026 S5 close-out) — the identity login,
// no scoped token — and converts its routines exactly like the pod path.
// The fake engine records no PUT: the plan command is read-only against
// the document either way.
func TestOpengymPlanEngineReadsEngineDocument(t *testing.T) {
	cloud := fakeAPI(t)
	defer cloud.Close()
	eng, f := newFakeEngine(t)
	f.stored = json.RawMessage(`{"routines":[{"id":"r1","name":"Push Day","ex":[{"id":"0171","sets":2,"mode":"reps","reps":10,"weight":12.5}]}]}`)
	f.rev = 3

	outDir := t.TempDir()
	_, errOut, err := runCLI(t, cloud.URL, "opengym-plan", "--engine", "--engine-url", eng.URL, "--out-dir", outDir)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(errOut, "1 routine(s) -> 1 plan file(s) written") {
		t.Errorf("expected the converted routine in the report:\n%s", errOut)
	}
	if len(f.puts) != 0 {
		t.Errorf("the plan command must not write the document, got %d PUT(s)", len(f.puts))
	}
	buf, rerr := os.ReadFile(filepath.Join(outDir, "Push-Day.plan.json"))
	if rerr != nil {
		t.Fatal(rerr)
	}
	if !strings.Contains(string(buf), "Push Day") {
		t.Errorf("the plan file must carry the routine name:\n%s", string(buf))
	}
}
