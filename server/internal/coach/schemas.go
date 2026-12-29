// schemas.go — JSON schemas for the answer shapes, handed to providers
// that can enforce a schema while decoding (ported from
// api/coach/core/schemas.js). Deliberately flat: no $ref, no anyOf/oneOf —
// the schema guarantees *shape* so a small model cannot ramble; validate.go
// remains the only judge of whether the contents are safe to act on.
package coach

import "encoding/json"

func jprops(properties map[string]any, required ...string) map[string]any {
	o := map[string]any{"type": "object", "properties": properties}
	if len(required) > 0 {
		o["required"] = required
	}
	return o
}

func jstr() map[string]any    { return map[string]any{"type": "string"} }
func jint() map[string]any    { return map[string]any{"type": "integer"} }
func jnumber() map[string]any { return map[string]any{"type": "number"} }
func jbool() map[string]any   { return map[string]any{"type": "boolean"} }
func jstrings() map[string]any {
	return map[string]any{"type": "array", "items": map[string]any{"type": "string"}}
}
func janyValue() map[string]any {
	return map[string]any{"type": []any{"number", "string", "boolean", "object", "array", "null"}}
}

// ReviewSchema: the review answer — summary, evidence, the change list and
// notes. `before`/`after` may hold any JSON value (the closed type list is
// the validator's, not the schema's).
var ReviewSchema = jprops(map[string]any{
	"coach_contract": jint(),
	"nochange":       jbool(),
	"reading":        jstr(),
	"summary":        jstr(),
	"evidence": jprops(map[string]any{
		"from": jstr(), "to": jstr(), "sessions": jint(),
	}),
	"changes": map[string]any{
		"type": "array",
		"items": jprops(map[string]any{
			"id":   jstr(),
			"type": jstr(),
			"target": jprops(map[string]any{
				"routineId": jstr(), "exId": jstr(), "weekday": jint(), "programmeId": jstr(),
			}),
			"before": janyValue(),
			"after":  janyValue(),
			"why":    jstr(),
		}, "type", "why"),
	},
	"notes": jstrings(),
}, "coach_contract")

// ExSchema: one exercise of a created plan.
var ExSchema = jprops(map[string]any{
	"id": jstr(), "sets": jint(), "mode": jstr(),
	"reps": jint(), "sec": jint(),
	"min": jint(), "speed": jnumber(),
	"weight": jnumber(), "prog": jstr(), "inc": jnumber(),
	"repsMin": jint(), "repsMax": jint(),
	"bodyweight": jbool(), "side": jbool(),
	"sg": jstr(), "why": jstr(), "position": jint(),
	"note": jstr(), "subs": map[string]any{"type": "array", "maxItems": 3, "items": jstr()},
}, "id", "sets")

// WeekSchema: the week spelled out day by day — every weekday declared and
// required, because a bare object is a schema a constrained decoder can
// only answer with {} (the model marks rest days with "rest").
var WeekSchema = map[string]any{
	"type":                 "object",
	"properties":           map[string]any{"0": jstr(), "1": jstr(), "2": jstr(), "3": jstr(), "4": jstr(), "5": jstr(), "6": jstr()},
	"required":             []any{"0", "1", "2", "3", "4", "5", "6"},
	"additionalProperties": false,
}

// CreateSchema: a created plan (and, with the refine rules, a revision).
// The caps are the validator's own, stated here as well because a request
// in the prompt is only a request.
var CreateSchema = jprops(map[string]any{
	"coach_contract": jint(),
	"name":           jstr(),
	"summary":        jstr(),
	"basedOn":        jstr(),
	"week":           WeekSchema,
	"routines": map[string]any{
		"type":     "array",
		"maxItems": 7,
		"items": jprops(map[string]any{
			"id": jstr(), "name": jstr(), "emoji": jstr(), "prog": jstr(), "why": jstr(),
			"ex": map[string]any{"type": "array", "maxItems": 20, "items": ExSchema},
		}, "id", "name", "ex"),
	},
	"customEx": map[string]any{
		"type":  "array",
		"items": jprops(map[string]any{"id": jstr(), "n": jstr(), "bp": jstr(), "desc": jstr(), "eq": jstr(), "primaries": jstrings(), "secondaries": jstrings(), "aliases": jstrings()}, "id", "n"),
	},
}, "coach_contract", "week", "routines")

// DebriefSchema: one workout read closely — nothing to apply.
var DebriefSchema = jprops(map[string]any{
	"coach_contract": jint(),
	"summary":        jstr(),
	"score":          jint(),
	"highlights":     jstrings(),
	"watch":          jstrings(),
	"nextTime":       jstrings(),
}, "coach_contract", "summary", "score")

// ItemSchema: one exercise of a routine action or a one-off workout.
var ItemSchema = jprops(map[string]any{
	"id": jstr(), "sets": jint(), "reps": jint(), "sec": jint(), "weight": jnumber(),
}, "id")

// AskSchema: a question in the chat — a plain-text answer, and optionally
// the actions the person confirms in the app.
var AskSchema = jprops(map[string]any{
	"coach_contract": jint(),
	"answer":         jstr(),
	"actions": map[string]any{
		"type":     "array",
		"maxItems": 8,
		"items": jprops(map[string]any{
			"type": map[string]any{"type": "string", "enum": []any{"routine", "schedule", "swap", "target", "workout", "start", "note", "exercise", "show", "import"}},
			"name": jstr(), "routineId": jstr(), "exId": jstr(), "to": jstr(), "libraryId": jstr(),
			"text": jstr(), "why": jstr(), "bp": jstr(), "mode": jstr(),
			"day": jint(), "sets": jint(), "reps": jint(), "sec": jint(),
			"items": map[string]any{"type": "array", "maxItems": 14, "items": ItemSchema},
		}, "type"),
	},
}, "coach_contract", "answer")

// AdaptSchema: a change to the workout running now. Every field flat and
// scalar, so a provider that closes every object can still write them.
var AdaptSchema = jprops(map[string]any{
	"coach_contract": jint(),
	"nochange":       jbool(),
	"reading":        jstr(),
	"summary":        jstr(),
	"changes": map[string]any{
		"type":     "array",
		"maxItems": 6,
		"items": jprops(map[string]any{
			"type": jstr(), "entry": jint(), "exId": jstr(), "to": jstr(),
			"sets": jint(), "reps": jint(), "sec": jint(), "weight": jnumber(), "pct": jint(), "rest": jint(), "place": jstr(),
			"why": jstr(),
		}, "type", "why"),
	},
}, "coach_contract")

// Schemas maps the prompt task to its answer schema (SCHEMAS in
// schemas.js; refine answers in the create format).
var Schemas = map[string]json.RawMessage{}

func init() {
	for task, schema := range map[string]any{
		"review":  ReviewSchema,
		"create":  CreateSchema,
		"refine":  CreateSchema,
		"debrief": DebriefSchema,
		"ask":     AskSchema,
		"adapt":   AdaptSchema,
	} {
		Schemas[task], _ = json.Marshal(schema)
	}
}

// SchemaFor returns one task's schema, or nil for the plain rung.
func SchemaFor(task string) json.RawMessage {
	if s, ok := Schemas[task]; ok {
		return s
	}
	return nil
}
