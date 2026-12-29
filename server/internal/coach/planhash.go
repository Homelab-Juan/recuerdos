// planhash.go — the plan fingerprint (ported from api/coach/core/plan-hash.js
// + payload.js canonicalPlan + frontend lib/coach.js's mirror of it).
//
// Fingerprint of the plan a proposal was computed against (FR-32): a
// mismatch means the plan genuinely moved, not that two implementations
// disagree about key order or about what "no weight" looks like. The
// canonical form is mode-aware, and every absent value is written out as a
// zero so "no weight" and "0 kg" cannot hash apart; `bodyweight` and `side`
// are RESOLVED against the catalogue rather than copied, so a plan that
// says nothing and an exercise the dataset already calls bodyweight hash
// the same.
//
// One documented deviation: their hash walks UTF-16 code units (JS
// strings); this one walks UTF-8 bytes. The fingerprint is self-consistent
// within the server — the parity fixtures pin the semantics (a proposal is
// stale exactly when the plan moved), not the hex value.
package coach

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
)

// canonicalEx is one exercise of the canonical plan: every field the
// fingerprint reads, every absent value written out.
type canonicalEx struct {
	ID         string
	Mode       string
	Sets       string
	Reps       string
	Sec        string
	Min        string
	Speed      string
	Weight     string
	Prog       string
	Inc        string
	RepsMin    string
	RepsMax    string
	Bodyweight string
	Side       string
	SG         string
}

func (e canonicalEx) String() string {
	return e.ID + ":" + e.Mode + ":" + e.Sets + ":" + e.Reps + ":" + e.Sec + ":" +
		e.Min + ":" + e.Speed + ":" + e.Weight + ":" + e.Prog + ":" + e.Inc + ":" +
		e.RepsMin + ":" + e.RepsMax + ":" + e.Bodyweight + ":" + e.Side + ":" + e.SG
}

// canonicalRoutine is one routine of the canonical plan.
type canonicalRoutine struct {
	ID   string
	Name string
	Prog string
	Ex   []canonicalEx
}

// CanonicalPlan is the plan reduced to exactly the fields that decide
// whether it has changed (canonicalPlan in payload.js, field for field).
type CanonicalPlan struct {
	Routines []canonicalRoutine
	// Week maps a weekday to the routine ids trained that day, in the
	// document's order — never sorted (it is the merge order).
	Week map[int][]string
}

// CanonicalPlanOf reduces the state document to its fingerprint shape.
func CanonicalPlanOf(S map[string]any) CanonicalPlan {
	loadCatalogue()
	custom := customOf(S)
	out := CanonicalPlan{Week: map[int][]string{}}
	for _, r := range dlist(S["routines"]) {
		m := dmap(r)
		if m == nil {
			continue
		}
		cr := canonicalRoutine{
			ID:   strOf(dident(m["id"])),
			Name: strOf(m["name"]),
			Prog: strOf(m["prog"]),
		}
		if cr.Name == "" {
			cr.Name = ""
		}
		for _, e := range dlist(m["ex"]) {
			em := dmap(e)
			if em == nil {
				continue
			}
			cat := exOf(strOf(em["id"]), custom)
			mode := modeOf(em, cat)
			ce := canonicalEx{
				ID:         strOf(dident(em["id"])),
				Mode:       mode,
				Sets:       jsNumOrZero(em["sets"]),
				Prog:       strOf(em["prog"]),
				Inc:        jsNumOrZero(em["inc"]),
				RepsMin:    jsNumOrZero(em["repsMin"]),
				RepsMax:    jsNumOrZero(em["repsMax"]),
				Bodyweight: "false",
				Side:       "false",
				SG:         strOf(em["sg"]),
			}
			switch mode {
			case "reps":
				ce.Reps = jsNumOrZero(em["reps"])
				ce.Weight = jsNumOrZero(em["weight"])
			case "time":
				ce.Sec = jsNumOrZero(em["sec"])
				ce.Weight = jsNumOrZero(em["weight"])
			case "cardio":
				ce.Min = jsNumOrZero(em["min"])
				ce.Speed = jsNumOrZero(em["speed"])
				// A cardio exercise's weight is always zero, as the
				// canonical form writes it.
				ce.Weight = "0"
			}
			ce.Bodyweight = boolStr(isBw(em, cat))
			ce.Side = boolStr(isPerSide(em))
			cr.Ex = append(cr.Ex, ce)
		}
		out.Routines = append(out.Routines, cr)
	}
	week := dmap(S["week"])
	if week != nil {
		for d := 0; d <= 6; d++ {
			vals := dlist(week[strconv.Itoa(d)])
			if len(vals) == 0 {
				continue
			}
			var ids []string
			for _, v := range vals {
				// A legacy bare string and a one-element list fold to the
				// same shape (the upgrade stability the parity fixtures
				// pin).
				ids = append(ids, strOf(v))
			}
			out.Week[d] = ids
		}
	}
	return out
}

func jsNumOrZero(v any) string {
	if v == nil {
		return "0"
	}
	switch t := v.(type) {
	case string:
		if t == "" {
			return "0"
		}
		return t
	default:
		if f, ok := dnumf(v); ok {
			return formatJSNumber(f, v)
		}
		return "0"
	}
}

// formatJSNumber renders a number the way JS String() would for the values
// the document holds: integers lose the decimal, the document's own literal
// wins when it is already that shape.
func formatJSNumber(f float64, original any) string {
	if n, ok := original.(json.Number); ok {
		s := n.String()
		// "60" stays "60"; "60.0" is not a shape the app writes.
		if f == float64(int64(f)) {
			return strconv.FormatInt(int64(f), 10)
		}
		return s
	}
	if f == float64(int64(f)) {
		return strconv.FormatInt(int64(f), 10)
	}
	return strconv.FormatFloat(f, 'f', -1, 64)
}

func boolStr(b bool) string {
	if b {
		return "true"
	}
	return "false"
}

// hashShape is the JSON the fingerprint walks (hashPlan's canonical
// string): routines as arrays, week as sorted "d=rid+rid" lines.
type hashShape struct {
	Routines []hashRoutine `json:"routines"`
	Week     []string      `json:"week"`
}

type hashRoutine []any

// HashPlan: the FNV-ish 64-bit fingerprint (two 32-bit accumulators, as
// theirs — Math.imul semantics on uint32).
func HashPlan(canon CanonicalPlan) string {
	shape := hashShape{Routines: []hashRoutine{}}
	for _, r := range canon.Routines {
		exStrs := make([]string, 0, len(r.Ex))
		for _, e := range r.Ex {
			exStrs = append(exStrs, e.String())
		}
		shape.Routines = append(shape.Routines, hashRoutine{r.ID, r.Name, r.Prog, exStrs})
	}
	var weekKeys []int
	for d := range canon.Week {
		weekKeys = append(weekKeys, d)
	}
	// Weekday keys sorted; the routine list within a day never is (it is
	// the merge order).
	sortInts(weekKeys)
	for _, d := range weekKeys {
		ids := canon.Week[d]
		joined := ""
		for i, id := range ids {
			if i > 0 {
				joined += "+"
			}
			joined += id
		}
		shape.Week = append(shape.Week, strconv.Itoa(d)+"="+joined)
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(shape); err != nil {
		return ""
	}
	canonStr := buf.String()
	// JSON.Encode appends a newline; the JS string has none.
	if len(canonStr) > 0 && canonStr[len(canonStr)-1] == '\n' {
		canonStr = canonStr[:len(canonStr)-1]
	}
	var h1, h2 uint32 = 0x811c9dc5, 0x01000193
	for i := 0; i < len(canonStr); i++ {
		c := uint32(canonStr[i])
		h1 = (h1 ^ c) * 0x01000193
		h2 = (h2 ^ ((c << 3) | uint32(i&7))) * 0x85ebca6b
	}
	return fmt.Sprintf("%08x%08x", h1, h2)
}

// PlanHash: the fingerprint of the document's plan — what a proposal's
// planHash is compared against.
func PlanHash(S map[string]any) string {
	return HashPlan(CanonicalPlanOf(S))
}

func sortInts(xs []int) {
	for i := 1; i < len(xs); i++ {
		for j := i; j > 0 && xs[j-1] > xs[j]; j-- {
			xs[j-1], xs[j] = xs[j], xs[j-1]
		}
	}
}

func strOf2(v any) string { return strOf(v) }
