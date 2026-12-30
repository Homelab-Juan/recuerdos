// Folders for routines (Q11, Discord "Allow routine grouping into folders",
// D#858): one optional name on the routine, `folder`, and Plan lists them
// under it in a section that folds away. "Archive" (in English or the
// reader's language) starts folded, for last block's routines. No new model:
// a routine without the key is in no folder, and an older app keeps the key
// as it keeps any other it does not know.
//
// The device-side parts (which folders are open, in localStorage) are not
// ported: the server holds no per-device view state, and groupRoutines /
// isArchive / folderOpen serve the Plan screen only. folderOf and foldersOf
// are what the tools read; cleanFolder is what the writes store.
package opengym

import (
	"regexp"
	"strings"
)

// folderMax is routine-folders.js FOLDER_MAX.
const folderMax = 40

var (
	folderControlRE = regexp.MustCompile("[\x00-\x1f\x7f]")
	folderSpaceRE   = regexp.MustCompile(`\s+`)
)

// tidyFolder is routine-folders.js tidyFolder: a typed folder name tidied, at
// whatever length: trimmed, single spaces; ” for none.
func tidyFolder(v any) string {
	s := str(v)
	s = folderControlRE.ReplaceAllString(s, " ")
	s = folderSpaceRE.ReplaceAllString(s, " ")
	return strings.TrimSpace(s)
}

// cleanFolder is routine-folders.js cleanFolder: a typed folder name as it is
// stored: tidied, at most FOLDER_MAX; ” for none.
func cleanFolder(v any) string {
	s := tidyFolder(v)
	r := []rune(s)
	if len(r) > folderMax {
		r = r[:folderMax]
	}
	return string(r)
}

// folderOf is routine-folders.js folderOf: the routine's folder, cleaned.
func folderOf(r any) string { return cleanFolder(objOf(r)["folder"]) }

// foldersOf is routine-folders.js foldersOf: the folders in use, in the order
// Plan lists them (where their first routine sits). Names match without case:
// "Push" and "push" are one folder — the first spelling wins.
func foldersOf(routines any) []string {
	var seen []string
	lower := map[string]bool{}
	for _, item := range listOf(routines) {
		r := objOf(item)
		if r == nil {
			continue
		}
		f := folderOf(r)
		if f == "" || lower[strings.ToLower(f)] {
			continue
		}
		lower[strings.ToLower(f)] = true
		seen = append(seen, f)
	}
	return seen
}
