// writes_test.go — the write tools' pure helpers, table-tested: the arg
// helpers of writes.go and the lib pieces the handlers stand on (the
// duplicate rule, the weigh-in rules, the text rules, the warm-up row rules).
package opengym

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

/* ---------- writes.go's own helpers ---------- */

func TestExpectedRevision(t *testing.T) {
	cases := []struct {
		name string
		in   any
		want int
		ok   bool
	}{
		{"whole number", json.Number("5"), 5, true},
		{"whole as float text", json.Number("5.0"), 5, true},
		{"negative", json.Number("-3"), -3, true},
		{"fraction", json.Number("5.5"), 0, false},
		{"not a number", json.Number("abc"), 0, false},
		{"absent", nil, 0, false},
		{"string", "5", 0, false},
		{"go float whole", float64(5), 5, true},
		{"go float fraction", float64(5.5), 0, false},
		{"bool", true, 0, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, ok := expectedRevision(c.in)
			if got != c.want || ok != c.ok {
				t.Errorf("expectedRevision(%v) = (%d, %v), want (%d, %v)", c.in, got, ok, c.want, c.ok)
			}
		})
	}
}

func TestGivenAny(t *testing.T) {
	cases := []struct {
		name   string
		params map[string]any
		want   bool
	}{
		{"empty", map[string]any{}, false},
		{"null value", map[string]any{"name": nil}, false},
		{"empty string is given", map[string]any{"name": ""}, true},
		{"id alone is not a change", map[string]any{"routine_id": "x"}, false},
		{"any of them", map[string]any{"folder": nil, "note": "x"}, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := givenAny(c.params, "name", "exercises", "add_exercises", "weekdays", "policy", "folder", "note"); got != c.want {
				t.Errorf("givenAny(%v) = %v, want %v", c.params, got, c.want)
			}
		})
	}
}

func TestLogWorkoutInput(t *testing.T) {
	params := map[string]any{
		"date":         "2026-12-30",
		"duration_min": json.Number("45"),
		"speed_unit":   "mph",
		"exercises": []any{
			map[string]any{
				"exercise":      "dumbbell curl",
				"create_custom": true,
				"body_part":     "arms",
				"sets": []any{
					map[string]any{"reps": json.Number("12"), "weight": json.Number("12"), "warmup": false},
				},
			},
		},
	}
	in := logWorkoutInput(params)
	if str(in["durationMin"]) != "45" {
		t.Errorf("duration_min did not become durationMin: %v", in["durationMin"])
	}
	if _, has := in["duration_min"]; has {
		t.Error("the snake_case key was kept")
	}
	if str(in["speedUnit"]) != "mph" {
		t.Errorf("speed_unit did not become speedUnit: %v", in["speedUnit"])
	}
	exs, ok := in["exercises"].([]any)
	if !ok || len(exs) != 1 {
		t.Fatalf("exercises = %v", in["exercises"])
	}
	row, _ := exs[0].(map[string]any)
	if str(row["exercise"]) != "dumbbell curl" || row["createCustom"] != true || str(row["bodyPart"]) != "arms" {
		t.Errorf("exercise row not normalised: %v", row)
	}
	if _, has := row["note"]; has {
		t.Error("an absent note was carried")
	}
	sets, _ := row["sets"].([]any)
	if len(sets) != 1 {
		t.Fatalf("sets = %v", row["sets"])
	}
	sRow, _ := sets[0].(map[string]any)
	if str(sRow["reps"]) != "12" || str(sRow["weight"]) != "12" || sRow["warmup"] != false {
		t.Errorf("set row not carried: %v", sRow)
	}
	if _, has := sRow["rir"]; has {
		t.Error("an absent set field was carried")
	}

	// An absent exercises list is still a list, as `(p.exercises || [])`
	// makes it; a junk element is an empty row, as the map of undefineds is.
	empty := logWorkoutInput(map[string]any{})
	exs, ok = empty["exercises"].([]any)
	if !ok || len(exs) != 0 {
		t.Errorf("absent exercises = %v", empty["exercises"])
	}
	junk := logWorkoutInput(map[string]any{"exercises": []any{"x"}})
	exs, _ = junk["exercises"].([]any)
	if len(exs) != 1 {
		t.Fatalf("junk exercise dropped: %v", exs)
	}
	jRow, _ := exs[0].(map[string]any)
	jSets, ok := jRow["sets"].([]any)
	if !ok || len(jSets) != 0 {
		t.Errorf("junk exercise row = %v", jRow)
	}
}

/* ---------- the lib pieces the handlers stand on ---------- */

func TestFindDuplicate(t *testing.T) {
	entries := []any{map[string]any{"id": "ex1", "sets": []any{map[string]any{"r": json.Number("12"), "w": json.Number("12"), "done": true}}}}
	S := map[string]any{"workouts": []any{map[string]any{"id": "mw1", "d": "2026-12-30", "entries": entries}}}

	// The same description again: the id is the description's, so it is the
	// same workout whatever else differs.
	got, sameReq, found := findDuplicate(S, map[string]any{"id": "mw1", "d": "2026-01-01", "entries": []any{}})
	if !found || !sameReq || str(got["id"]) != "mw1" {
		t.Errorf("same id = (%v, %v, %v)", got, sameReq, found)
	}
	// A different session on the same day with the same sets: a duplicate by
	// description, not by id.
	got, sameReq, found = findDuplicate(S, map[string]any{"id": "mw2", "d": "2026-12-30", "entries": entries})
	if !found || sameReq || str(got["id"]) != "mw1" {
		t.Errorf("same entries = (%v, %v, %v)", got, sameReq, found)
	}
	// Another day's sets are another session.
	other := []any{map[string]any{"id": "ex1", "sets": []any{map[string]any{"r": json.Number("10"), "w": json.Number("12"), "done": true}}}}
	_, _, found = findDuplicate(S, map[string]any{"id": "mw3", "d": "2026-12-30", "entries": other})
	if found {
		t.Error("different sets called a duplicate")
	}
	_, _, found = findDuplicate(S, map[string]any{"id": "mw4", "d": "2026-12-31", "entries": entries})
	if found {
		t.Error("another day called a duplicate")
	}
	_, _, found = findDuplicate(map[string]any{}, map[string]any{"id": "x", "d": "2026-12-30"})
	if found {
		t.Error("an empty history called a duplicate")
	}
}

func TestWeighInOff(t *testing.T) {
	cases := []struct {
		typed, last float64
		limit       []float64
		want        bool
	}{
		{78.4, 70, nil, false},
		{85, 70, nil, true},
		{80, 70, nil, false}, // 14.3% — within
		{81, 70, nil, true},  // 15.7% — off
		{70, 70, nil, false}, // the same weight
		{0, 70, nil, false},  // nothing typed
		{78, 0, nil, false},  // nothing to compare to
		{78, 70, []float64{0.1}, true},
		{78, 70, []float64{0.2}, false},
	}
	for _, c := range cases {
		if got := weighInOff(c.typed, c.last, c.limit...); got != c.want {
			t.Errorf("weighInOff(%v, %v, %v) = %v, want %v", c.typed, c.last, c.limit, got, c.want)
		}
	}
}

func TestCleanTimeVal(t *testing.T) {
	cases := []struct {
		in   any
		want any
	}{
		{"07:12", "07:12"},
		{"7:12", "07:12"},
		{" 09:05 ", "09:05"},
		{"07:12:33", "07:12"}, // the regex without an end anchor cuts the tail
		{"24:00", nil},
		{"07:60", nil},
		{"", nil},
		{nil, nil},
		{"abc", nil},
		{json.Number("712"), nil},
	}
	for _, c := range cases {
		if got := cleanTimeVal(c.in); !reflect.DeepEqual(got, c.want) {
			t.Errorf("cleanTimeVal(%v) = %v, want %v", c.in, got, c.want)
		}
	}
}

func TestWeekdaysOf(t *testing.T) {
	cases := []struct {
		name    string
		in      any
		want    []int
		problem string
	}{
		{"names", []any{"monday", "friday"}, []int{1, 5}, ""},
		{"case and spaces", []any{" Monday ", "FRIDAY"}, []int{1, 5}, ""},
		{"numbers", []any{json.Number("0"), json.Number("6")}, []int{0, 6}, ""},
		{"duplicates and order", []any{"tuesday", "monday", "monday"}, []int{1, 2}, ""},
		{"not a list", "monday", nil, "weekdays must be a list"},
		{"out of range", []any{json.Number("7")}, nil, "not a weekday: 7"},
		{"unknown name", []any{"mondayx"}, nil, `not a weekday: "mondayx"`},
		{"fraction", []any{json.Number("1.5")}, nil, "not a weekday: 1.5"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := weekdaysOf(c.in)
			if got.problem != c.problem {
				t.Errorf("problem = %q, want %q", got.problem, c.problem)
			}
			if !reflect.DeepEqual(got.days, c.want) {
				t.Errorf("days = %v, want %v", got.days, c.want)
			}
		})
	}
}

func TestSliceUTF16AndLen(t *testing.T) {
	cases := []struct {
		text string
		n    int
		want string
	}{
		{"hello", 2, "he"},
		{"hello", 10, "hello"},
		{"hello", 0, ""},
		{"hello", -1, ""},
		{"日本語", 2, "日本"},
		{"a😀b", 2, "a"},       // the emoji does not fit in what is left
		{"a😀b", 3, "a😀"},      // it fits whole
		{"a😀b", 4, "a😀b"},     // all of it
		{"😀", 1, ""},          // never a lone half
		{"", 5, ""},           // nothing to cut
		{"héllo", 5, "héllo"}, // é is one unit, like JS counts it
	}
	for _, c := range cases {
		if got := sliceUTF16(c.text, c.n); got != c.want {
			t.Errorf("sliceUTF16(%q, %d) = %q, want %q", c.text, c.n, got, c.want)
		}
	}
	lenCases := []struct {
		text string
		want int
	}{
		{"hello", 5},
		{"héllo", 5},
		{"日本語", 3},
		{"😀", 2},
		{"a😀b", 4},
		{"", 0},
	}
	for _, c := range lenCases {
		if got := utf16Len(c.text); got != c.want {
			t.Errorf("utf16Len(%q) = %d, want %d", c.text, got, c.want)
		}
	}
}

func TestNumText(t *testing.T) {
	cases := []struct {
		in   any
		want string
	}{
		{12.0, "12"},
		{12.5, "12.5"},
		{-2.25, "-2.25"},
		{0.0, "0"},
		{json.Number("3.5"), "3.5"},
		{json.Number("1000"), "1000"},
	}
	for _, c := range cases {
		if got := numText(c.in); got != c.want {
			t.Errorf("numText(%v) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestImportId(t *testing.T) {
	a := importId("mw", "dumbbell curl, 12 kg, 12/12/10")
	if a != importId("mw", "dumbbell curl, 12 kg, 12/12/10") {
		t.Error("the same description did not get the same id")
	}
	if a == importId("mw", "dumbbell curl, 12 kg, 12/12/11") {
		t.Error("another description got the same id")
	}
	if !strings.HasPrefix(a, "mw") {
		t.Errorf("id %q lost its prefix", a)
	}
	for _, r := range a[2:] {
		if !strings.ContainsRune("0123456789abcdefghijklmnopqrstuvwxyz", r) {
			t.Errorf("id %q is not base-36", a)
			break
		}
	}
	// The hash runs over UTF-16 code units: an emoji counts as two, and a
	// name with one never collides with the same name without.
	if importId("mw", "a😀b") != importId("mw", "a😀b") {
		t.Error("an emoji description is not stable")
	}
	if importId("mw", "a😀b") == importId("mw", "aab") {
		t.Error("an emoji and two letters hashed the same")
	}
	if importId("mw", "") == "" {
		t.Error("an empty description has no id")
	}
}

func TestCleanSgGap(t *testing.T) {
	cases := []struct {
		in   any
		want float64
	}{
		{json.Number("30"), 30},
		{"45", 45},
		{30.6, 31}, // rounded like the app's own stepper
		{-5, 0},
		{0, 0},
		{nil, 0},
		{"abc", 0},
		{1e9, sgGapMax}, // the rest picker's own ceiling
	}
	for _, c := range cases {
		if got := cleanSgGap(c.in); got != c.want {
			t.Errorf("cleanSgGap(%v) = %v, want %v", c.in, got, c.want)
		}
	}
}

func TestClampIntGoAndCleanOwnRow(t *testing.T) {
	clampCases := []struct {
		in   any
		lo   float64
		hi   float64
		want *float64
	}{
		{json.Number("5"), 1, 10, fp(5)},
		{0.0, 1, 10, fp(1)},    // clamped up to the floor
		{100.0, 1, 10, fp(10)}, // clamped down to the ceiling
		{5.6, 1, 10, fp(6)},    // rounded like Math.round
		{"7", 1, 10, fp(7)},    // Number("7")
		{"abc", 1, 10, nil},    // Number("abc") is NaN
		{nil, 1, 10, fp(1)},    // Number(null) is 0, clamped
	}
	for _, c := range clampCases {
		got := clampIntGo(c.in, c.lo, c.hi)
		if (got == nil) != (c.want == nil) || (got != nil && *got != *c.want) {
			t.Errorf("clampIntGo(%v, %v, %v) = %v, want %v", c.in, c.lo, c.hi, got, c.want)
		}
	}

	rowCases := []struct {
		name string
		row  map[string]any
		want map[string]any
	}{
		{"bare bar", map[string]any{"wb": true, "r": float64(10)}, map[string]any{"wb": true, "r": float64(10)}},
		{"percent", map[string]any{"wp": float64(50), "r": float64(10)}, map[string]any{"wp": float64(50), "r": float64(10)}},
		{"percent over the ceiling", map[string]any{"wp": float64(200), "r": float64(10)}, map[string]any{"wp": float64(95), "r": float64(10)}},
		{"percent under the floor", map[string]any{"wp": float64(2), "r": float64(10)}, map[string]any{"wp": float64(5), "r": float64(10)}},
		{"zero is the body alone", map[string]any{"wp": float64(0), "r": float64(10)}, map[string]any{"wp": float64(0), "r": float64(10)}},
		{"null percent is the body alone", map[string]any{"wp": nil, "r": float64(10)}, map[string]any{"wp": float64(0), "r": float64(10)}},
		{"reps clamped", map[string]any{"wp": float64(50), "r": float64(100)}, map[string]any{"wp": float64(50), "r": float64(30)}},
		{"no reps is junk", map[string]any{"wp": float64(50)}, nil},
		{"no percent is junk", map[string]any{"r": float64(10)}, nil},
		{"junk reps", map[string]any{"r": "x", "wp": float64(50)}, nil},
		{"junk percent", map[string]any{"r": float64(10), "wp": "abc"}, nil},
		{"nil row", nil, nil},
	}
	for _, c := range rowCases {
		t.Run(c.name, func(t *testing.T) {
			if got := cleanOwnRow(c.row); !reflect.DeepEqual(got, c.want) {
				t.Errorf("cleanOwnRow(%v) = %v, want %v", c.row, got, c.want)
			}
		})
	}
}

func TestAddWeighIn(t *testing.T) {
	S := map[string]any{}
	r1 := addWeighIn(S, weighInAdd{d: "2026-12-30", at: "07:12", w: 78.4, t: 1000}, "")
	if r1 == nil {
		t.Fatal("the first weigh-in of the day was not added")
	}
	if num0(r1["w"]) != 78.4 || str(r1["at"]) != "07:12" {
		t.Fatalf("reading = %v", r1)
	}
	days := listOf(S["bodyweight"])
	if len(days) != 1 {
		t.Fatalf("days = %v", days)
	}
	day := objOf(days[0])
	if str(day["d"]) != "2026-12-30" || len(readingsOf(day)) != 1 {
		t.Fatalf("day = %v", day)
	}

	// The same time of the same day corrects the reading instead of adding a
	// twin — and keeps its id, so the correction is the same reading.
	r2 := addWeighIn(S, weighInAdd{d: "2026-12-30", at: "07:12", w: 79.0, t: 2000}, "")
	if r2 == nil || str(r2["id"]) != str(r1["id"]) || num0(r2["w"]) != 79.0 {
		t.Fatalf("correction = %v (want id %s, w 79)", r2, str(r1["id"]))
	}
	if len(readingsOf(objOf(listOf(S["bodyweight"])[0]))) != 1 {
		t.Error("the correction added a twin")
	}

	// Another time of the day is another reading.
	r3 := addWeighIn(S, weighInAdd{d: "2026-12-30", at: "08:00", w: 79.5, t: 3000}, "")
	if r3 == nil || str(r3["id"]) == str(r1["id"]) {
		t.Fatalf("the second reading = %v", r3)
	}
	if len(readingsOf(objOf(listOf(S["bodyweight"])[0]))) != 2 {
		t.Error("the second reading did not land")
	}

	// Junk never lands: a day that is not a day, a weight that is not one.
	if addWeighIn(S, weighInAdd{d: "30-12-2026", at: "07:00", w: 70, t: 1}, "") != nil {
		t.Error("a junk date landed")
	}
	if addWeighIn(S, weighInAdd{d: "2026-12-30", at: "07:00", w: 0, t: 1}, "") != nil {
		t.Error("a zero weight landed")
	}

	// A day from before the readings (no `ins`) is one reading of its own,
	// so a new time on it joins rather than corrects.
	legacy := map[string]any{"bodyweight": []any{map[string]any{"d": "2026-12-29", "w": 70.0, "t": 500.0}}}
	if addWeighIn(legacy, weighInAdd{d: "2026-12-29", at: "09:00", w: 71, t: 600}, "") == nil {
		t.Fatal("the legacy day's new reading was not added")
	}
	if len(readingsOf(objOf(listOf(legacy["bodyweight"])[0]))) != 2 {
		t.Error("the legacy day did not keep its own reading beside the new one")
	}
}
