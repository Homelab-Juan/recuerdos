package opengym

import (
	"testing"
)

func TestMergeWeightUpsertsAndPreserves(t *testing.T) {
	existing := []BodyweightDay{
		{D: "2026-12-01", W: 80.0, T: 100}, // openGym-only: preserved
		{D: "2026-12-02", W: 79.5, T: 200}, // agrees: left alone
		{D: "2026-12-03", W: 79.0, T: 300}, // diverges: Recuerdos wins
	}
	incoming := []WeightDay{
		{Date: "2026-12-03", Kg: 78.6, AtMs: 300},
		{Date: "2026-12-02", Kg: 79.5, AtMs: 200},
		{Date: "2026-12-04", Kg: 78.4, AtMs: 400}, // new day: pushed
	}

	merged, rep := MergeWeight(existing, incoming)

	if rep.Pushed != 1 || rep.Replaced != 1 || rep.Preserved != 1 || rep.Unchanged {
		t.Fatalf("unexpected report: %+v", rep)
	}
	if len(merged) != 4 {
		t.Fatalf("expected 4 days, got %d: %+v", len(merged), merged)
	}
	for i := 1; i < len(merged); i++ {
		if merged[i-1].D > merged[i].D {
			t.Fatalf("result not sorted by day: %+v", merged)
		}
	}
	byDay := map[string]BodyweightDay{}
	for _, d := range merged {
		byDay[d.D] = d
	}
	if byDay["2026-12-01"].W != 80.0 {
		t.Fatalf("openGym-only day was touched: %+v", byDay["2026-12-01"])
	}
	if byDay["2026-12-03"].W != 78.6 {
		t.Fatalf("Recuerdos did not win the divergent day: %+v", byDay["2026-12-03"])
	}
	if byDay["2026-12-04"].W != 78.4 || byDay["2026-12-04"].T != 400 {
		t.Fatalf("new day lost: %+v", byDay["2026-12-04"])
	}
}

func TestMergeWeightAgreementIsUnchanged(t *testing.T) {
	existing := []BodyweightDay{{D: "2026-12-02", W: 79.5, T: 200}}
	incoming := []WeightDay{{Date: "2026-12-02", Kg: 79.52, AtMs: 200}} // inside a tenth

	merged, rep := MergeWeight(existing, incoming)
	if !rep.Unchanged || rep.Pushed != 0 || rep.Replaced != 0 || rep.Preserved != 0 {
		t.Fatalf("agreement must be unchanged: %+v", rep)
	}
	if len(merged) != 1 || merged[0].W != 79.52 {
		t.Fatalf("agreement must not rewrite the stored value: %+v", merged)
	}
}

func TestMergeWeightSameDayKeepsNewest(t *testing.T) {
	incoming := []WeightDay{
		{Date: "2026-12-05", Kg: 79.9, AtMs: 100},
		{Date: "2026-12-05", Kg: 78.8, AtMs: 500},
		{Date: "2026-12-05", Kg: 79.1, AtMs: 300},
	}
	merged, rep := MergeWeight(nil, incoming)
	if rep.Pushed != 1 || rep.Unchanged {
		t.Fatalf("one day must be pushed once: %+v", rep)
	}
	if len(merged) != 1 || merged[0].W != 78.8 || merged[0].T != 500 {
		t.Fatalf("newest measurement per day must win: %+v", merged)
	}
}

func TestMergeWeightEmptyIncomingPreservesEverything(t *testing.T) {
	existing := []BodyweightDay{{D: "2026-12-01", W: 80.0, T: 1}}
	merged, rep := MergeWeight(existing, nil)
	if !rep.Unchanged || rep.Preserved != 1 || len(merged) != 1 {
		t.Fatalf("empty incoming must preserve: %+v %+v", rep, merged)
	}
}
