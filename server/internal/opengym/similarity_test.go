package opengym

import (
	"reflect"
	"sort"
	"strings"
	"testing"
)

// The catalogue facts these tests pin (catalogue.json, embedded 2026-12-29):
// 0025 = "barbell bench press" (chest/barbell/pectorals, primaries [chest]);
// the curated alias table resolves "bench press" to 0025; "arm circles" is
// spelled twice (3905/3996 — the ambiguous reference); 4133 carries a
// secondary-muscle addition ("lower back") over its raw sm list; the drawing
// aliases map ids onto the exercises they draw.

// uniqueCatalogueNameRow is the first catalogue row whose folded name bag is
// unique in the index and absent from the curated alias table — the "name"
// rung of the ladder, found in the data rather than assumed.
func uniqueCatalogueNameRow(t *testing.T) Exercise {
	t.Helper()
	counts := map[string]int{}
	for _, ex := range catalogueRows {
		counts[strings.Join(sortedWords(wordsOf(ex.Name)), " ")]++
	}
	alias := aliasIndex()
	for _, ex := range catalogueRows {
		bag := strings.Join(sortedWords(wordsOf(ex.Name)), " ")
		if _, ok := alias[bag]; ok {
			continue
		}
		if counts[bag] == 1 {
			return ex
		}
	}
	t.Fatal("no catalogue row with a unique non-alias name bag")
	return Exercise{}
}

// nearNameReference is the first "name minus its last word" query the index
// answers as a unique near miss — the "near" rung, found in the data.
func nearNameReference(t *testing.T) (string, string) {
	t.Helper()
	for _, ex := range catalogueRows {
		w := wordsOf(ex.Name)
		if len(w) < 3 {
			continue
		}
		q := strings.Join(w[:len(w)-1], " ")
		co := exerciseCandidates(q, similarMaxLimit)
		if co.kind == "near" && co.id != "" {
			return q, co.id
		}
	}
	t.Fatal("no near-name reference in the catalogue")
	return "", ""
}

func TestSimilarAnchorLadder(t *testing.T) {
	// A catalogue id names the row itself.
	if res := FindSimilarExercises(SimilarQuery{Reference: "0025"}); res.AnchorID != "0025" ||
		res.MatchedBy != "id" || res.AnchorName != "barbell bench press" {
		t.Errorf("id reference = %+v, want anchor 0025 via id", res)
	}

	// A drawing's alias id resolves to the exercise it draws (the one hop
	// lookupExercise owns) — and the anchor is excluded from its own
	// candidates.
	var keys []string
	for k := range drawAliases {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var aliasID, target string
	for _, k := range keys {
		if to, ok := drawAliases[k]; ok {
			if _, ok := catalogueByID[to]; ok {
				aliasID, target = k, to
				break
			}
		}
	}
	if aliasID == "" {
		t.Fatal("no drawing alias with a catalogue target")
	}
	res := FindSimilarExercises(SimilarQuery{Reference: aliasID})
	if res.MatchedBy != "alias" || res.AnchorID != target {
		t.Errorf("drawing alias %q = %+v, want anchor %q via alias", aliasID, res, target)
	}
	for _, c := range res.Candidates {
		if c.ID == target {
			t.Errorf("anchor %q rides its own candidates", target)
		}
	}

	// The curated alias table: "bench press" is the canonical barbell press.
	res = FindSimilarExercises(SimilarQuery{Reference: "bench press"})
	if res.MatchedBy != "alias" || res.AnchorID != "0025" || res.AnchorName != "barbell bench press" {
		t.Errorf("curated alias = %+v, want anchor 0025 via alias", res)
	}

	// An exact name the catalogue spells once resolves by name.
	row := uniqueCatalogueNameRow(t)
	res = FindSimilarExercises(SimilarQuery{Reference: row.Name})
	if res.MatchedBy != "name" || res.AnchorID != row.ID {
		t.Errorf("name %q = %+v, want anchor %q via name", row.Name, res, row.ID)
	}

	// A near miss resolves to the unique closest entry — the same answer
	// exerciseCandidates itself gives.
	q, nearID := nearNameReference(t)
	res = FindSimilarExercises(SimilarQuery{Reference: q})
	if res.MatchedBy != "near" || res.AnchorID != nearID {
		t.Errorf("near reference %q = %+v, want anchor %q via near", q, res, nearID)
	}

	// A name the catalogue spells twice is a question, not an answer: the
	// tied rows come back as resolution candidates, no anchor.
	res = FindSimilarExercises(SimilarQuery{Reference: "arm circles"})
	if res.MatchedBy != "ambiguous" || res.AnchorID != "" || len(res.Candidates) != 2 {
		t.Fatalf("ambiguous reference = %+v, want no anchor and two candidates", res)
	}
	gotIDs := []string{}
	for _, c := range res.Candidates {
		gotIDs = append(gotIDs, c.ID)
	}
	sort.Strings(gotIDs)
	if gotIDs[0] != "3905" || gotIDs[1] != "3996" {
		t.Errorf("ambiguous candidates = %v, want 3905+3996", gotIDs)
	}

	// Nothing close: an honest empty, never a failure.
	res = FindSimilarExercises(SimilarQuery{Reference: "zzzqqqxyz"})
	if res.MatchedBy != "none" || len(res.Candidates) != 0 || res.Total != 0 || res.AnchorID != "" {
		t.Errorf("unknown reference = %+v, want none with empty candidates", res)
	}

	// No reference at all: the zero answer.
	zero := FindSimilarExercises(SimilarQuery{Reference: "   "})
	if zero.AnchorID != "" || zero.MatchedBy != "" || len(zero.Candidates) != 0 || zero.Total != 0 {
		t.Errorf("empty reference = %+v, want the zero result", zero)
	}
}

func TestSimilarRankingIsDeterministic(t *testing.T) {
	q := SimilarQuery{Reference: "bench press"}
	first := FindSimilarExercises(q)
	// Interleaved queries must not leak state into the answer (no shared
	// mutable order anywhere on the path).
	_ = FindSimilarExercises(SimilarQuery{Reference: "squat", Equipment: "barbell"})
	_ = FindSimilarExercises(SimilarQuery{Reference: "arm circles"})
	second := FindSimilarExercises(q)
	third := FindSimilarExercises(q)
	if !reflect.DeepEqual(first, second) || !reflect.DeepEqual(second, third) {
		t.Fatalf("same query diverged:\n%+v\n%+v\n%+v", first, second, third)
	}
	if len(first.Candidates) == 0 {
		t.Fatal("bench press returned no candidates")
	}
	// The ranking is the attribute order: candidates[0] is the argmax under
	// the same comparator the sort applies (recomputed here independently).
	type cand struct {
		id    string
		score float64
		name  string
	}
	anchor := catalogueByID["0025"]
	var best cand
	for _, ex := range catalogueRows {
		if ex.ID == "0025" || !similarPasses(ex, q) {
			continue
		}
		s := similarScore(anchor, ex)
		if s <= 0 {
			continue
		}
		c := cand{id: ex.ID, score: s, name: ex.Name}
		if best.id == "" || s > best.score ||
			(s == best.score && (c.name < best.name || (c.name == best.name && c.id < best.id))) {
			best = c
		}
	}
	if first.Candidates[0].ID != best.id {
		t.Errorf("top candidate = %q, want the attribute argmax %q", first.Candidates[0].ID, best.id)
	}
	// Shared-primary-muscle rows are present for a chest anchor, and the
	// anchor itself never rides its own list.
	chest := 0
	for _, c := range first.Candidates {
		if c.ID == "0025" {
			t.Errorf("anchor 0025 rides its own candidates")
		}
		for _, m := range c.PrimaryMuscles {
			if m == "chest" {
				chest++
				break
			}
		}
	}
	if chest == 0 {
		t.Errorf("no chest-primary candidate among %+v", first.Candidates)
	}
}

func TestSimilarFilters(t *testing.T) {
	// Equipment is a case-insensitive substring; body part and category are
	// exact — search_exercises' own posture.
	res := FindSimilarExercises(SimilarQuery{Reference: "bench press", Equipment: "BARBELL"})
	if len(res.Candidates) == 0 {
		t.Fatal("barbell filter returned nothing")
	}
	for _, c := range res.Candidates {
		if !strings.Contains(strings.ToLower(c.Equipment), "barbell") {
			t.Errorf("candidate %q equipment %q fails the barbell filter", c.Name, c.Equipment)
		}
	}
	res = FindSimilarExercises(SimilarQuery{Reference: "bench press", BodyPart: "chest"})
	for _, c := range res.Candidates {
		if c.BodyPart != "chest" {
			t.Errorf("candidate %q body part %q fails the chest filter", c.Name, c.BodyPart)
		}
	}
	res = FindSimilarExercises(SimilarQuery{Reference: "bench press", Category: "cardio"})
	if len(res.Candidates) == 0 {
		t.Fatal("cardio filter returned nothing (category matches alone score)")
	}
	for _, c := range res.Candidates {
		if c.Category != "cardio" {
			t.Errorf("candidate %q category %q fails the cardio filter", c.Name, c.Category)
		}
	}
	// An impossible combination: the anchor stays resolved, the candidate
	// list is honestly empty — empty ≠ failure.
	res = FindSimilarExercises(SimilarQuery{Reference: "bench press", Equipment: "zzz"})
	if res.MatchedBy != "alias" || res.AnchorID != "0025" || len(res.Candidates) != 0 || res.Total != 0 {
		t.Errorf("impossible filter = %+v, want a resolved anchor and honest empty", res)
	}
}

func TestSimilarLimitClamps(t *testing.T) {
	small := FindSimilarExercises(SimilarQuery{Reference: "bench press", Limit: 3})
	if len(small.Candidates) > 3 || small.Total < len(small.Candidates) {
		t.Errorf("limit 3 = %d rows (total %d), want ≤3", len(small.Candidates), small.Total)
	}
	for _, limit := range []int{0, -5} {
		res := FindSimilarExercises(SimilarQuery{Reference: "bench press", Limit: limit})
		if len(res.Candidates) > similarDefaultLimit {
			t.Errorf("limit %d = %d rows, want the default %d", limit, len(res.Candidates), similarDefaultLimit)
		}
	}
	big := FindSimilarExercises(SimilarQuery{Reference: "bench press", Limit: 1000})
	if len(big.Candidates) > similarMaxLimit {
		t.Errorf("limit 1000 = %d rows, want the clamp %d", len(big.Candidates), similarMaxLimit)
	}
	if big.Total > similarMaxLimit && len(big.Candidates) != similarMaxLimit {
		t.Errorf("total %d > clamp but %d rows returned", big.Total, len(big.Candidates))
	}
}

func TestSimilarRowTags(t *testing.T) {
	// 4133: the secondary additions ride the row (smOf), the raw sm list is
	// never mutated, and the catalogue's own defaults fill the tags.
	ex := catalogueByID["4133"]
	if ex.ID == "" {
		t.Fatal("catalogue row 4133 missing")
	}
	row := similarRow(ex)
	sawAdd := false
	for _, m := range row.SecondaryMuscles {
		if m == "lower back" {
			sawAdd = true
		}
	}
	if !sawAdd {
		t.Errorf("4133 secondary muscles %v lack the catalogue addition", row.SecondaryMuscles)
	}
	for _, m := range ex.Sm {
		if m == "lower back" {
			t.Errorf("the raw sm list was mutated: %v", ex.Sm)
		}
	}
	if row.Category != "strength" {
		t.Errorf("4133 category = %q, want the catalogue default", row.Category)
	}
	if row.Classic != isClassicID("4133") {
		t.Errorf("4133 classic = %v, want isClassicID", row.Classic)
	}
	// A row with no primaries omits them — unknown, never zero.
	if len(row.PrimaryMuscles) != 0 {
		t.Errorf("4133 primaries = %v, want omitted (the row carries none)", row.PrimaryMuscles)
	}
	// The classic flag is the v1.4.0 core's own provenance.
	var classicID string
	for _, cid := range cfClassicIDs() {
		if _, ok := catalogueByID[cid]; ok {
			classicID = cid
			break
		}
	}
	if classicID != "" && !similarRow(catalogueByID[classicID]).Classic {
		t.Errorf("classic id %q row lacks the classic tag", classicID)
	}
	// The degenerate row: defaults only.
	empty := similarRow(Exercise{ID: "x", Name: "x"})
	if empty.Category != "strength" || empty.PrimaryMuscles != nil || empty.SecondaryMuscles != nil {
		t.Errorf("degenerate row = %+v, want defaults only", empty)
	}
}

// cfClassicIDs exposes the v13Ids set to the test without re-reading the
// embedded file (the init already built classicIDs from it).
func cfClassicIDs() []string {
	out := make([]string, 0, len(classicIDs))
	for id := range classicIDs {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}
