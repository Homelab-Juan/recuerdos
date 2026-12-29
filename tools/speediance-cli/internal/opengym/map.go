// Package opengym converts Speediance session payloads into the generic CSV
// dialect openGym imports (Settings → Data & backup → Import from another
// app). One row per logged set; totals-only sessions become one summary row.
//
// The exercise map (Speediance name → openGym catalogue id) ships embedded;
// openGym's catalogue is the source of truth (owner decision 2026-12-28), so
// mapped rows carry openGym's id and name verbatim and unmapped names import
// as custom exercises — openGym creates them, nothing drops.
package opengym

import (
	"embed"
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

//go:embed exercise-map.json
var embeddedMaps embed.FS

// Tier classifies how a Speediance exercise name was mapped onto the openGym
// catalogue by the mapping pass.
const (
	TierExact  = "exact"
	TierNear   = "near"
	TierAlias  = "alias"
	TierCustom = "custom"
)

// MapEntry is one Speediance→openGym exercise mapping. OpenGymID keeps its
// wire shape verbatim (the catalogue uses zero-padded string ids like "0025"
// as often as integers) so the CSV `exercise id` column round-trips.
// The enrichment fields (secondary muscles, equipment, kind, laterality) come
// from `library --details` and ride the map for the review artifact; the
// converter reads only SpeedianceName/Muscle/OpenGymID/OpenGymName/Tier.
type MapEntry struct {
	SpeedianceID     int64           `json:"speediance_id"`
	SpeedianceName   string          `json:"speediance_name"`
	Muscle           string          `json:"muscle"`
	SecondaryMuscles []string        `json:"secondary_muscles,omitempty"`
	Equipment        []string        `json:"equipment,omitempty"`
	Kind             string          `json:"kind,omitempty"`
	Unilateral       bool            `json:"unilateral,omitempty"`
	OpenGymID        json.RawMessage `json:"opengym_id"`
	OpenGymName      string          `json:"opengym_name"`
	Tier             string          `json:"tier"`
	Note             string          `json:"note,omitempty"`
}

// Mapping indexes a map document by Speediance exercise name.
type Mapping struct {
	Generated string     `json:"generated"`
	Source    string     `json:"speediance_source"`
	Entries   []MapEntry `json:"entries"`

	byName map[string]MapEntry
}

// LoadMapping reads the exercise map from path; "" loads the embedded map.
// A malformed document is an error; entries whose opengym_id is null or
// absent are custom exercises and stay out of the lookup index.
func LoadMapping(path string) (*Mapping, error) {
	var data []byte
	var err error
	if path == "" {
		data, err = embeddedMaps.ReadFile("exercise-map.json")
	} else {
		data, err = os.ReadFile(path)
	}
	if err != nil {
		return nil, fmt.Errorf("read exercise map: %w", err)
	}
	var m Mapping
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, fmt.Errorf("parse exercise map: %w", err)
	}
	m.byName = make(map[string]MapEntry, len(m.Entries))
	for _, e := range m.Entries {
		if len(e.OpenGymID) == 0 || string(e.OpenGymID) == "null" {
			continue
		}
		key := strings.ToLower(strings.TrimSpace(e.SpeedianceName))
		if key != "" {
			m.byName[key] = e
		}
	}
	return &m, nil
}

// Lookup returns the mapped entry for a Speediance exercise name
// (case-insensitive), or false when the name maps to nothing.
func (m *Mapping) Lookup(name string) (MapEntry, bool) {
	if m == nil {
		return MapEntry{}, false
	}
	e, ok := m.byName[strings.ToLower(strings.TrimSpace(name))]
	return e, ok
}

// MappedCount reports how many entries carry an openGym id.
func (m *Mapping) MappedCount() int {
	if m == nil {
		return 0
	}
	return len(m.byName)
}
