package ai

import (
	"context"
	"strings"
	"testing"
)

func TestAllowedNumbersCoverToolData(t *testing.T) {
	results := []ToolResult{{
		Name: "weekly_summary",
		Data: map[string]any{
			"2026-W52": map[string]any{"sessions": 3, "duration_secs": 5400, "calories": 900},
		},
		Meta: map[string]any{"derivation_version": 1, "contract_version": "test/1"},
	}}
	allowed := allowedNumbers(results)
	for _, n := range []string{"3", "5400", "900", "2026", "52", "1"} {
		if !allowed[n] {
			t.Errorf("allowed numbers missing %q: %v", n, allowed)
		}
	}
}

func TestUncitedNumbersDetected(t *testing.T) {
	allowed := map[string]bool{"3": true, "5400": true}
	bad := uncitedNumbers("3 sessions over 5400 seconds and 42 extras", allowed)
	if len(bad) != 1 || bad[0] != "42" {
		t.Fatalf("bad = %v, want [42]", bad)
	}
}

func TestUncitedNumbersDeduplicated(t *testing.T) {
	allowed := map[string]bool{"1": true}
	bad := uncitedNumbers("42 and 42 again and 42.5 variants", allowed)
	if len(bad) != 2 { // "42" once; "42.5" normalises to its own token
		t.Fatalf("bad = %v", bad)
	}
}

func TestValidateLabelsUncited(t *testing.T) {
	allowed := map[string]bool{"3": true}
	vr := ResponseValidator{}.Validate("3 sessions, 42 weeks", allowed)
	if len(vr.UnvalidatedNumbers) != 1 || vr.UnvalidatedNumbers[0] != "42" {
		t.Fatalf("validation = %+v", vr)
	}
}

func TestCorrectionInstructionNamesNumbers(t *testing.T) {
	instr := CorrectionInstruction([]string{"42", "7.5"})
	if !strings.Contains(instr, "42") || !strings.Contains(instr, "7.5") {
		t.Fatalf("instruction = %q", instr)
	}
}

func TestDeterministicIsCitedByConstruction(t *testing.T) {
	// Documents why the baseline skips validation: the renderer formats
	// tool numbers ("1h 30m" out of 5400s), so validating its prose
	// against the raw tool JSON would flag the formatter's own units.
	results := []ToolResult{{Name: "weekly_summary", Data: testWeeklyData()}}
	allowed := allowedNumbers(results)
	ans, err := DeterministicPlanner{}.Answer(context.Background(), AnswerRequest{Context: results})
	if err != nil {
		t.Fatal(err)
	}
	if len(uncitedNumbers(ans.Text, allowed)) == 0 {
		t.Fatal("expected the formatter's derived units to be absent from raw tool numbers")
	}
}
