// A short note on one set (set menu → Note): "grip slipped", "a little
// twinge", "felt easy". It rides on the set row as `note` (on a per-side set
// the row, not a side; on a timed per-side pair the L row, where the menu
// opens), is kept when the workout is saved, and shows as a small line under
// the row in the workout and after the set in History. It goes into the CSV
// export (`set_note`) and MCP get_workout (`sets[].note`).
package opengym

import "strings"

// setNoteMax is set-notes.ts SET_NOTE_MAX.
const setNoteMax = 140

// setNoteOf is set-notes.ts setNoteOf: the set's note, trimmed, or "" when it
// has none.
func setNoteOf(s any) string {
	sm := objOf(s)
	if sm == nil {
		return ""
	}
	n, _ := sm["note"].(string)
	return strings.TrimSpace(n)
}
