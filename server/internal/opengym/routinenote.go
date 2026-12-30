// A note for the whole routine (#1742): how to run it ("keep rests strict",
// "drop the last isolation set when short on time"), written in the routine
// editor under its name and shown, read only, at the top of a workout that
// holds its exercises. Not copied into the logged workout.
//
// `routine.note`: optional plain text, line breaks kept, at most
// ROUTINE_NOTE_MAX characters. An empty note removes the key. A routine is
// merged field by field (sync-merge.ts stampEntry, `_f.note`), so a note
// edited on one device and an exercise added on another both hold; an older
// app carries the field along untouched.
package opengym

import (
	"regexp"
	"strings"
)

// routineNoteMax is routine-note.ts ROUTINE_NOTE_MAX.
const routineNoteMax = 1000

var (
	noteCRLFRE  = regexp.MustCompile("\r\n?")
	noteCtrlRE  = regexp.MustCompile("[\x00-\x08\x0b-\x1f\x7f]")
	noteBlankRE = regexp.MustCompile("\n{3,}")
)

// cleanRoutineNote is routine-note.ts cleanRoutineNote: a note as it is
// stored: line breaks kept, control characters out, trimmed, capped; ” for
// none. Upstream slices by UTF-16 code unit and drops a half character a cut
// would leave; this slices by rune, so an emoji past the cap is dropped whole
// rather than halved — the same intent, one code unit different on astral
// characters.
func cleanRoutineNote(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = noteCRLFRE.ReplaceAllString(s, "\n")
	s = strings.ReplaceAll(s, "\t", " ")
	s = noteCtrlRE.ReplaceAllString(s, "")
	s = noteBlankRE.ReplaceAllString(s, "\n\n")
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) > routineNoteMax {
		r = r[:routineNoteMax]
	}
	return string(r)
}

// routineNoteOf is routine-note.ts routineNoteOf: the note a routine holds,
// cleaned; ” for none.
func routineNoteOf(r any) string { return cleanRoutineNote(objOf(r)["note"]) }

// setRoutineNote is routine-note.ts setRoutineNote: writes the note into a
// routine draft — an empty one removes the key.
func setRoutineNote(r map[string]any, v any) {
	if note := cleanRoutineNote(v); note != "" {
		r["note"] = note
	} else {
		delete(r, "note")
	}
}

// sessionRoutineNote is one routine's note as sessionRoutineNotes reports it.
type sessionRoutineNote struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Note string `json:"note"`
}

// sessionRoutineNotes is routine-note.ts sessionRoutineNotes: the notes of
// the routines whose exercises a workout holds (each entry's `rid`), in the
// order they first come up: a combined session shows each, an exercise added
// on top inherits its block's routine, and a freestyle session has none.
func sessionRoutineNotes(S any, workout any) []sessionRoutineNote {
	wm := objOf(workout)
	if wm == nil {
		return nil
	}
	var out []sessionRoutineNote
	seen := map[string]bool{}
	for _, item := range listOf(wm["entries"]) {
		e := objOf(item)
		if e == nil {
			continue
		}
		rid, _ := e["rid"].(string)
		if rid == "" || seen[rid] {
			continue
		}
		seen[rid] = true
		for _, rItem := range listOf(objOf(S)["routines"]) {
			r := objOf(rItem)
			if r == nil || str(r["id"]) != rid {
				continue
			}
			if note := routineNoteOf(r); note != "" {
				out = append(out, sessionRoutineNote{ID: rid, Name: str(r["name"]), Note: note})
			}
			break
		}
	}
	return out
}
