// A colour tag on one set (TestFlight 11-08): the lifter's own code, whatever
// it means to them (a grip, a machine, "felt off", a top set). It rides on the
// set row as `tag`, one of the tags' ids, an optional field: a set without it
// is what it always was, and an app from before this ignores it. On a per-side
// set the row, not a side. It syncs with the workout, shows in the set row and
// History, and goes into the CSV export (`set_color`) and MCP get_workout
// (`sets[].color_tag`). Never colour alone: every tag has a shape and a name
// too, so it reads without colour vision and to a screen reader.
package opengym

// setTag is one of the app's set tags: its id, its colour and its shape.
type setTag struct {
	ID    string
	Color string
	Shape string
}

// setTags is set-tags.ts SET_TAGS.
var setTags = []setTag{
	{ID: "red", Color: "#ff453a", Shape: "●"},
	{ID: "orange", Color: "#ff9f0a", Shape: "▲"},
	{ID: "yellow", Color: "#ffd60a", Shape: "■"},
	{ID: "green", Color: "#30d158", Shape: "◆"},
	{ID: "blue", Color: "#0a84ff", Shape: "★"},
	{ID: "purple", Color: "#bf5af2", Shape: "♥"},
}

// setTagByID is set-tags.ts BY_ID.
var setTagByID = func() map[string]setTag {
	m := make(map[string]setTag, len(setTags))
	for _, x := range setTags {
		m[x.ID] = x
	}
	return m
}()

// setTagName is set-tags.ts setTagName: the tag's name in the app's language.
func setTagName(id string) string {
	switch id {
	case "red":
		return t("Red")
	case "orange":
		return t("Orange")
	case "yellow":
		return t("Yellow")
	case "green":
		return t("Green")
	case "blue":
		return t("Blue")
	case "purple":
		return t("Purple")
	default:
		return ""
	}
}

// setTagOf is set-tags.ts setTagOf: the set's tag, or nil for a plain set or
// one it does not know.
func setTagOf(s any) *setTag {
	sm := objOf(s)
	if sm == nil {
		return nil
	}
	id, _ := sm["tag"].(string)
	if tag, ok := setTagByID[id]; ok {
		return &tag
	}
	return nil
}

// withSetTag is set-tags.ts withSetTag: the row with tag `id`, or without one
// for "" or an id that is not a tag. Never mutates.
func withSetTag(row any, id string) map[string]any {
	out := copyMap(objOf(row))
	if out == nil {
		out = map[string]any{}
	}
	delete(out, "tag")
	if _, ok := setTagByID[id]; ok {
		out["tag"] = id
	}
	return out
}

// setTagCell is set-tags.ts setTagCell: the CSV cell: the tag's id ("blue"),
// blank without one.
func setTagCell(s any) string {
	if tag := setTagOf(s); tag != nil {
		return tag.ID
	}
	return ""
}
