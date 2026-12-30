package opengym

import (
	"sort"
	"strings"
)

// ADR 0027 M2 — the embedded library's deterministic similarity surface.
//
// catalogue.json IS the read-only capture: 5632 exercises plus the mapping
// surfaces (the drawing aliases, the curated alias table, the v1.4.0 classic
// ids, the secondary-muscle additions), and the muscle overlay
// (primaries/secondaries/muscleGroups/MuscleWeights) baked in by the
// generator. This file is the exported surface the training registry's
// find_similar_exercises tool rides: the anchor ladder (catalogue id →
// drawing alias → curated alias → exact name → near name — the same steps
// log_workout's resolveExercise walks, with the same honesty: a name the
// catalogue spells twice is a question, not an answer) + attribute-driven
// ranking (shared primary muscles, shared secondary muscles and muscle
// groups, equipment, body part, target, category, name-word overlap) with
// the catalogue's own curated tags on every row.
//
// No model judgment, no embeddings (vectors are not a milestone, ADR 0027
// D3/D6), no remote writes (ADR 0021 boundary unchanged). The candidate
// universe is the embedded catalogue itself: the profile's custom exercises
// and merges live on the openGym plane (the ask path's search_exercises),
// and this plane does not cross into it — the owner-scoped derivation the
// tool adds (the logged-history marks) stays in the training registry.
//
// Deterministic: the same query returns the same rows in the same order
// (score desc → name asc → id asc; catalogue order never leaks through).

// SimilarExercise is one ranked candidate — or, when the reference names
// more than one exercise or nothing close, one resolution candidate: the
// curated tags the milestone names (bp/eq/tg/mg/cat) + the muscle overlay +
// the classic-id provenance. Unknown attributes are omitted, never zero
// (the M1a tool vocabulary rule: unknown ≠ 0).
type SimilarExercise struct {
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	BodyPart         string   `json:"body_part,omitempty"`
	Target           string   `json:"target,omitempty"`
	Equipment        string   `json:"equipment,omitempty"`
	MachineGroup     string   `json:"machine_group,omitempty"`
	Category         string   `json:"category,omitempty"`
	PrimaryMuscles   []string `json:"primary_muscles,omitempty"`
	SecondaryMuscles []string `json:"secondary_muscles,omitempty"`
	MuscleGroups     []string `json:"muscle_groups,omitempty"`
	Classic          bool     `json:"classic,omitempty"`
}

// SimilarQuery is one find_similar_exercises call: the reference exercise
// (a catalogue id, a drawing's alias id, a curated alias, an exact name or a
// near name) + the hard filters + the bounded candidate limit.
type SimilarQuery struct {
	Reference string
	Equipment string
	BodyPart  string
	Category  string
	Limit     int
}

// SimilarResult is the answer: the resolved anchor (empty when the reference
// names nothing — an honest empty, never a failure), MatchedBy naming the
// step of the ladder that answered (id | alias | name | near | ambiguous |
// none), the ranked candidates (the resolution candidates when ambiguous or
// none), and Total = the matches before the limit was applied.
type SimilarResult struct {
	AnchorID   string
	AnchorName string
	MatchedBy  string
	Candidates []SimilarExercise
	Total      int
}

const (
	similarDefaultLimit = 15
	similarMaxLimit     = 50
)

// FindSimilarExercises ranks the embedded library against one reference
// exercise under the query's filters. Deterministic and read-only: the
// catalogue is never mutated, no state document is read, and the ranking is
// the attribute order below — never a model judgment.
func FindSimilarExercises(q SimilarQuery) SimilarResult {
	ref := strings.TrimSpace(q.Reference)
	limit := q.Limit
	if limit <= 0 {
		limit = similarDefaultLimit
	}
	limit = min(limit, similarMaxLimit)
	if ref == "" {
		return SimilarResult{}
	}

	// The anchor ladder — the same steps the library's own name resolution
	// owns, with its own honesty carried over.
	anchor, matchedBy, resolution := resolveSimilarAnchor(ref)
	if anchor.ID == "" {
		// ambiguous / none: the resolution candidates ARE the answer.
		rows := make([]SimilarExercise, 0, len(resolution))
		for _, id := range resolution {
			if ex, ok := catalogueByID[id]; ok {
				rows = append(rows, similarRow(ex))
			}
		}
		return SimilarResult{MatchedBy: matchedBy, Candidates: rows, Total: len(rows)}
	}

	type scoredEx struct {
		score float64
		ex    Exercise
	}
	scored := []scoredEx{}
	for _, ex := range catalogueRows {
		if ex.ID == anchor.ID {
			continue // similar to it is not it
		}
		if !similarPasses(ex, q) {
			continue
		}
		if score := similarScore(anchor, ex); score > 0 {
			scored = append(scored, scoredEx{score: score, ex: ex})
		}
	}
	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].score != scored[j].score {
			return scored[i].score > scored[j].score
		}
		if scored[i].ex.Name != scored[j].ex.Name {
			return scored[i].ex.Name < scored[j].ex.Name
		}
		return scored[i].ex.ID < scored[j].ex.ID
	})
	rows := make([]SimilarExercise, 0, min(limit, len(scored)))
	for _, s := range scored {
		if len(rows) >= limit {
			break
		}
		rows = append(rows, similarRow(s.ex))
	}
	return SimilarResult{
		AnchorID: anchor.ID, AnchorName: anchor.Name, MatchedBy: matchedBy,
		Candidates: rows, Total: len(scored),
	}
}

// resolveSimilarAnchor is the reference ladder: a catalogue id (canonical),
// a drawing's alias id (the one alias hop lookupExercise owns), then the
// curated-alias / exact-name / near-name steps exerciseCandidates already
// owns. The second answer names the step; the third carries the resolution
// candidates when the name means more than one exercise or nothing close.
func resolveSimilarAnchor(ref string) (anchor Exercise, matchedBy string, resolution []string) {
	if ex, ok := catalogueByID[ref]; ok {
		return ex, "id", nil
	}
	if ex, ok := lookupExercise(ref); ok {
		return ex, "alias", nil
	}
	co := exerciseCandidates(ref, similarMaxLimit)
	if co.id != "" {
		if ex, ok := catalogueByID[co.id]; ok {
			switch co.kind {
			case "alias":
				return ex, "alias", nil
			case "near":
				return ex, "near", nil
			default: // exact — the catalogue spells this name once
				return ex, "name", nil
			}
		}
	}
	by := co.kind
	if by == "exact" || by == "near" {
		by = "ambiguous"
	}
	return Exercise{}, by, co.candidates
}

// similarPasses is search_exercises' filter posture: body part and category
// are exact (the catalogue's own vocabulary; an empty category reads as the
// catalogue's default "strength"), equipment is a case-insensitive substring
// (the equipment strings vary), an absent filter passes everything.
func similarPasses(ex Exercise, q SimilarQuery) bool {
	if q.BodyPart != "" && ex.BodyPart != q.BodyPart {
		return false
	}
	if q.Equipment != "" && !strings.Contains(strings.ToLower(ex.Equipment), strings.ToLower(q.Equipment)) {
		return false
	}
	if q.Category != "" && similarCategory(ex) != q.Category {
		return false
	}
	return true
}

// similarScore is the deterministic attribute ranking: shared primary
// muscles outweigh shared secondary muscles and muscle groups; equipment,
// body part and target matches each outweigh any single shared muscle line;
// the category tie is small; name-word overlap rewards the variants of the
// same movement (wordsOf folds the dataset's own synonyms). Unknown
// attributes contribute nothing — never a penalty, never a fabricated zero
// (unknown ≠ 0).
func similarScore(a, b Exercise) float64 {
	score := 0.0
	score += float64(sharedTokenCount(a.Primaries, b.Primaries)) * 100
	score += float64(sharedTokenCount(smOf(a), smOf(b))) * 30
	score += float64(sharedTokenCount(a.MuscleGroups, b.MuscleGroups)) * 30
	if a.Equipment != "" && strings.EqualFold(a.Equipment, b.Equipment) {
		score += 40
	}
	if a.BodyPart != "" && a.BodyPart == b.BodyPart {
		score += 40
	}
	if a.Target != "" && strings.EqualFold(a.Target, b.Target) {
		score += 40
	}
	if similarCategory(a) == similarCategory(b) {
		score += 10
	}
	score += float64(sharedTokenCount(wordsOf(a.Name), wordsOf(b.Name))) * 20
	return score
}

// similarCategory is libraryRow's posture: the catalogue's category, or its
// own default "strength" when the row carries none.
func similarCategory(ex Exercise) string {
	if ex.Category == "" {
		return "strength"
	}
	return ex.Category
}

// sharedTokenCount counts the distinct tokens both lists carry (each side
// de-duplicated first — a repeated muscle counts once).
func sharedTokenCount(a, b []string) int {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	set := make(map[string]bool, len(a))
	for _, v := range a {
		set[v] = true
	}
	n := 0
	seen := map[string]bool{}
	for _, v := range b {
		if set[v] && !seen[v] {
			seen[v] = true
			n++
		}
	}
	return n
}

// similarRow is one catalogue row as a candidate: libraryRow's tag posture
// (the category defaults to the catalogue's own "strength"), the muscle
// overlay in the canonical order (inMuscleOrder — deterministic output),
// the secondary additions applied (smOf — the same conservative catalogue
// additions the muscle layer reads; the raw row is never mutated) and the
// classic-id provenance (the v1.4.0 core — the app picker's own signal).
func similarRow(ex Exercise) SimilarExercise {
	row := SimilarExercise{
		ID:           ex.ID,
		Name:         ex.Name,
		BodyPart:     ex.BodyPart,
		Target:       ex.Target,
		Equipment:    ex.Equipment,
		MachineGroup: ex.MachineGroup,
		Category:     similarCategory(ex),
		Classic:      isClassicID(ex.ID),
	}
	if len(ex.Primaries) > 0 {
		row.PrimaryMuscles = inMuscleOrder(ex.Primaries)
	}
	if sm := smOf(ex); len(sm) > 0 {
		row.SecondaryMuscles = inMuscleOrder(sm)
	}
	if len(ex.MuscleGroups) > 0 {
		row.MuscleGroups = inMuscleOrder(ex.MuscleGroups)
	}
	return row
}
