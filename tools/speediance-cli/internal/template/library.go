package template

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/stozo04/speediance-cli/v2/internal/api"
)

// muscleChunkSize is how many ids are enriched per detail call (GOAL.md §9.4).
const muscleChunkSize = 50

// FetchLibrary returns the exercise catalog for a device as [{id,name,muscle,tab}]
// in first-seen order (GOAL.md §9.4). It walks tabs (skipping custom ones),
// collects actions deduped by id, then enriches muscle names in id chunks.
func FetchLibrary(ctx context.Context, client *api.Client, deviceType int) ([]Exercise, error) {
	dt := strconv.Itoa(deviceType)

	tabsEnv, err := client.GetJSON(ctx, "/app/actionLibraryTab/list?deviceType="+dt)
	if err != nil {
		return nil, err
	}
	var tabs []struct {
		ID       json.Number     `json:"id"`
		Name     string          `json:"name"`
		IsCustom json.RawMessage `json:"isCustom"`
	}
	if len(tabsEnv.Data) > 0 {
		if err := json.Unmarshal(tabsEnv.Data, &tabs); err != nil {
			return nil, fmt.Errorf("library tabs decode failed: %w", err)
		}
	}

	// Ordered set of actions, deduped by id (first tab/group wins).
	var order []int64
	byID := make(map[int64]*Exercise)

	for _, t := range tabs {
		if truthy(t.IsCustom) {
			continue
		}
		grpEnv, err := client.GetJSON(ctx,
			"/app/actionLibraryGroup/trainingPartGroup?tabId="+t.ID.String()+"&deviceTypeList="+dt)
		if err != nil {
			return nil, err
		}
		var groups []struct {
			ActionLibraryGroupList []struct {
				ID    *json.Number `json:"id"`
				Title string       `json:"title"`
			} `json:"actionLibraryGroupList"`
		}
		if len(grpEnv.Data) > 0 {
			if err := json.Unmarshal(grpEnv.Data, &groups); err != nil {
				return nil, fmt.Errorf("library groups decode failed for tab %s: %w", t.ID.String(), err)
			}
		}

		for _, mg := range groups {
			for _, a := range mg.ActionLibraryGroupList {
				if a.ID == nil {
					continue
				}
				aid, err := numToInt64(*a.ID)
				if err != nil {
					continue
				}
				if _, exists := byID[aid]; exists {
					continue
				}
				order = append(order, aid)
				byID[aid] = &Exercise{ID: aid, Name: a.Title, Muscle: "", Tab: t.Name}
			}
		}
	}

	// Enrich muscle names in chunks of 50 ids.
	for i := 0; i < len(order); i += muscleChunkSize {
		end := i + muscleChunkSize
		if end > len(order) {
			end = len(order)
		}
		chunk := order[i:end]
		parts := make([]string, len(chunk))
		for j, id := range chunk {
			parts[j] = "ids=" + strconv.FormatInt(id, 10)
		}
		detEnv, err := client.GetJSON(ctx, "/app/actionLibraryGroup/list?"+strings.Join(parts, "&"))
		if err != nil {
			return nil, err
		}
		var details []struct {
			ID                  *json.Number `json:"id"`
			MainMuscleGroupName string       `json:"mainMuscleGroupName"`
		}
		if len(detEnv.Data) > 0 {
			if err := json.Unmarshal(detEnv.Data, &details); err != nil {
				client.Logger().Warn("library muscle details decode failed", "err", err)
				continue
			}
		}
		for _, d := range details {
			if d.ID == nil {
				continue
			}
			did, err := numToInt64(*d.ID)
			if err != nil {
				continue
			}
			if ex, ok := byID[did]; ok {
				ex.Muscle = d.MainMuscleGroupName
			}
		}
	}

	out := make([]Exercise, 0, len(order))
	for _, id := range order {
		out = append(out, *byID[id])
	}
	return out, nil
}

// truthy reports whether a raw JSON value is "truthy" in the Python sense, used
// for the isCustom tab flag (true / non-zero / non-empty). Absent, null, false,
// 0, and "" are falsy.
func truthy(raw json.RawMessage) bool {
	s := strings.TrimSpace(string(raw))
	switch s {
	case "", "null", "false", "0", "0.0", `""`, "[]", "{}":
		return false
	default:
		return true
	}
}

// rawLibraryRow mirrors an actionLibraryGroup/list batch row — the fields the
// rich catalog needs (speediance-mcp's summarize_exercise vocabulary). Observed
// live shapes (EU catalog, 2026-11/12): `accessories` is a comma-separated id
// STRING on every row ("4,1"), isBarbell/isCustom/isLeftRight are 0/1 ints,
// recommendedWeight may be absent.
type rawLibraryRow struct {
	ID                       int64            `json:"id"`
	Title                    string           `json:"title"`
	Accessories              string           `json:"accessories"`
	IsLeftRight              int              `json:"isLeftRight"`
	IsBarbell                int              `json:"isBarbell"`
	IsSingleJoint            int              `json:"isSingleJoint"`
	IsVbt                    int              `json:"isVbt"`
	IsCustom                 int              `json:"isCustom"`
	MetValue                 float64          `json:"metValue"`
	DifficultyID             int64            `json:"difficultyId"`
	RecommendedWeight        *float64         `json:"recommendedWeight"`
	CompletionMethod         *int             `json:"completionMethod"`
	DataStatType             *int             `json:"dataStatType"`
	MainMuscleGroupList      []muscleGroupRef `json:"mainMuscleGroupList"`
	AuxiliaryMuscleGroupList []muscleGroupRef `json:"auxiliaryMuscleGroupList"`
}

type muscleGroupRef struct {
	MuscleGroupName string `json:"muscleGroupName"`
}

// FetchLibraryDetails walks the same tabs/groups as FetchLibrary — but keeps
// EVERY tab (custom ones included, flagged per item) and the batch rows' full
// fields: main + secondary muscles, named equipment, laterality, set kind.
// It is the source of the v2 exercise map and the review artifact; the frozen
// four-field FetchLibrary output is untouched beside it.
func FetchLibraryDetails(ctx context.Context, client *api.Client, deviceType int) ([]ExerciseDetail, error) {
	dt := strconv.Itoa(deviceType)
	names, err := accessoryNames(ctx, client)
	if err != nil {
		return nil, err
	}

	tabsEnv, err := client.GetJSON(ctx, "/app/actionLibraryTab/list?deviceType="+dt)
	if err != nil {
		return nil, err
	}
	var tabs []struct {
		ID   json.Number `json:"id"`
		Name string      `json:"name"`
	}
	if len(tabsEnv.Data) > 0 {
		if err := json.Unmarshal(tabsEnv.Data, &tabs); err != nil {
			return nil, fmt.Errorf("library tabs decode failed: %w", err)
		}
	}

	// Ordered set of actions, deduped by id (first tab/group wins) — the same
	// walk as FetchLibrary, custom tabs included.
	var order []int64
	tabOf := make(map[int64]string)
	for _, t := range tabs {
		grpEnv, err := client.GetJSON(ctx,
			"/app/actionLibraryGroup/trainingPartGroup?tabId="+t.ID.String()+"&deviceTypeList="+dt)
		if err != nil {
			return nil, err
		}
		var groups []struct {
			ActionLibraryGroupList []struct {
				ID    *json.Number `json:"id"`
				Title string       `json:"title"`
			} `json:"actionLibraryGroupList"`
		}
		if len(grpEnv.Data) > 0 {
			if err := json.Unmarshal(grpEnv.Data, &groups); err != nil {
				return nil, fmt.Errorf("library groups decode failed for tab %s: %w", t.Name, err)
			}
		}
		for _, mg := range groups {
			for _, a := range mg.ActionLibraryGroupList {
				if a.ID == nil {
					continue
				}
				aid, err := numToInt64(*a.ID)
				if err != nil {
					continue
				}
				if _, exists := tabOf[aid]; exists {
					continue
				}
				tabOf[aid] = t.Name
				order = append(order, aid)
			}
		}
	}

	byID := make(map[int64]*rawLibraryRow, len(order))
	for i := 0; i < len(order); i += muscleChunkSize {
		end := i + muscleChunkSize
		if end > len(order) {
			end = len(order)
		}
		chunk := order[i:end]
		parts := make([]string, 0, len(chunk))
		for _, id := range chunk {
			parts = append(parts, "ids="+strconv.FormatInt(id, 10))
		}
		env, err := client.GetJSON(ctx, "/app/actionLibraryGroup/list?"+strings.Join(parts, "&"))
		if err != nil {
			return nil, err
		}
		var rows []rawLibraryRow
		if len(env.Data) > 0 {
			if err := json.Unmarshal(env.Data, &rows); err != nil {
				return nil, fmt.Errorf("library details decode failed: %w", err)
			}
		}
		for j := range rows {
			r := rows[j]
			byID[r.ID] = &r
		}
	}

	out := make([]ExerciseDetail, 0, len(order))
	for _, id := range order {
		r, ok := byID[id]
		if !ok {
			continue
		}
		out = append(out, r.detail(tabOf[id], names))
	}
	return out, nil
}

func (r *rawLibraryRow) detail(tab string, names map[int64]string) ExerciseDetail {
	d := ExerciseDetail{
		ID:            r.ID,
		Name:          r.Title,
		Tab:           tab,
		Unilateral:    r.IsLeftRight == 1,
		IsBarbell:     r.IsBarbell == 1,
		IsSingleJoint: r.IsSingleJoint == 1,
		IsVbt:         r.IsVbt == 1,
		IsCustom:      r.IsCustom == 1,
		MetValue:      r.MetValue,
		DifficultyID:  r.DifficultyID,
		Kind:          KindOf(r.CompletionMethod, r.DataStatType),
	}
	if len(r.MainMuscleGroupList) > 0 {
		d.Muscle = r.MainMuscleGroupList[0].MuscleGroupName
	}
	for _, m := range r.AuxiliaryMuscleGroupList {
		if m.MuscleGroupName != "" {
			d.SecondaryMuscles = append(d.SecondaryMuscles, m.MuscleGroupName)
		}
	}
	for _, id := range splitCSVIDs(r.Accessories) {
		if n, ok := names[id]; ok && n != "" {
			d.Equipment = append(d.Equipment, n)
		}
	}
	if r.RecommendedWeight != nil {
		d.RecommendedWeightKg = *r.RecommendedWeight
	}
	return d
}

// splitCSVIDs parses the comma-separated accessory id string every live row
// carries ("4,1"); non-numeric parts are dropped (speediance-mcp's _ids).
func splitCSVIDs(csv string) []int64 {
	var out []int64
	for _, part := range strings.Split(csv, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if n, err := strconv.ParseInt(part, 10, 64); err == nil {
			out = append(out, n)
		}
	}
	return out
}

// accessoryNames maps the small accessory ids (1 Flat Bench, 4 Barbell,
// 5 Handles…) to their names via /app/accessories/list.
func accessoryNames(ctx context.Context, client *api.Client) (map[int64]string, error) {
	env, err := client.GetJSON(ctx, "/app/accessories/list")
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID   json.Number `json:"id"`
		Name string      `json:"name"`
	}
	if len(env.Data) > 0 {
		if err := json.Unmarshal(env.Data, &rows); err != nil {
			return nil, fmt.Errorf("accessories decode failed: %w", err)
		}
	}
	names := make(map[int64]string, len(rows))
	for _, r := range rows {
		if id, err := numToInt64(r.ID); err == nil {
			names[id] = strings.TrimSpace(r.Name)
		}
	}
	return names, nil
}
