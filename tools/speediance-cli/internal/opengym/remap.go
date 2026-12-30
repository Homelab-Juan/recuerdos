package opengym

import (
	"embed"
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"
)

// The freshness report (ADR 0022 D3): the exercise map is curated by explicit
// passes, never by the converter — so a pass starts by seeing the diff. The
// report classifies every finding between the Speediance library (live or a
// dump), the embedded map, and the embedded openGym catalogue id set:
//
//   - unmapped: a library name the map does not know — the pass maps it
//     (exact/near/alias) or marks it custom.
//   - stale: a mapped entry whose openGym id is in neither the current
//     catalogue nor its alias table — the id is gone; re-curate.
//   - aliased: a mapped entry whose id the catalogue documents as replaced —
//     adopt the replacement or keep the alias (the catalogue resolves it).
//   - retired: a map entry whose Speediance name left the library — history
//     rows still reference it, so pruning is a pass decision, not automatic.
//   - custom: the known customs (null openGym id) — openGym created them.
//
// Pure functions only; the CLI command fetches and prints (MACHINE_CONTRACT).

//go:embed catalogue-ids.json
var embeddedCatalogueIDs embed.FS

// Report sections, in the order a pass works them.
const (
	SectionUnmapped = "unmapped"
	SectionStale    = "stale"
	SectionAliased  = "aliased"
	SectionRetired  = "retired"
	SectionCustom   = "custom"
)

// ReportSections is the canonical section order (sort keys and output).
var ReportSections = []string{SectionUnmapped, SectionStale, SectionAliased, SectionRetired, SectionCustom}

// CatalogueIDs is the id set of the openGym catalogue the map targets,
// generated from the openGym catalogue document (in this repo:
// server/internal/opengym/catalogue.json — the render source of truth). IDs
// carries every current exercise id as the catalogue spells it (zero-padded
// strings like "0025" as often as plain ones); Aliases maps legacy ids to
// their current replacement — the catalogue's own alias table.
type CatalogueIDs struct {
	Generated string            `json:"generated"`
	Source    string            `json:"source"`
	IDs       []string          `json:"ids"`
	Aliases   map[string]string `json:"aliases"`

	idSet map[string]bool
}

// LoadCatalogueIDs reads the id set from path; "" loads the embedded set.
func LoadCatalogueIDs(path string) (*CatalogueIDs, error) {
	var data []byte
	var err error
	if path == "" {
		data, err = embeddedCatalogueIDs.ReadFile("catalogue-ids.json")
	} else {
		data, err = os.ReadFile(path)
	}
	if err != nil {
		return nil, fmt.Errorf("read catalogue ids: %w", err)
	}
	var c CatalogueIDs
	if err := json.Unmarshal(data, &c); err != nil {
		return nil, fmt.Errorf("parse catalogue ids: %w", err)
	}
	c.idSet = make(map[string]bool, len(c.IDs))
	for _, id := range c.IDs {
		c.idSet[id] = true
	}
	return &c, nil
}

// HasID reports whether key is a current catalogue id.
func (c *CatalogueIDs) HasID(key string) bool {
	return c != nil && c.idSet[key]
}

// Replacement returns the current id the alias table documents for key, and
// whether key is an alias key at all.
func (c *CatalogueIDs) Replacement(key string) (string, bool) {
	if c == nil {
		return "", false
	}
	r, ok := c.Aliases[key]
	return r, ok
}

// LibraryExercise is the slice of a library row the report needs — both the
// frozen and the rich library shapes carry these fields.
type LibraryExercise struct {
	ID       int64
	Name     string
	Muscle   string
	Tab      string
	IsCustom bool
}

// ReportItem is one finding. Sections are independent views: an entry can be
// both aliased and retired, and both rows carry the full context.
type ReportItem struct {
	Section        string `json:"section"`
	SpeedianceID   int64  `json:"speediance_id"`
	SpeedianceName string `json:"speediance_name"`
	Muscle         string `json:"muscle,omitempty"`
	Tab            string `json:"tab,omitempty"`
	OpenGymID      string `json:"opengym_id,omitempty"`
	OpenGymName    string `json:"opengym_name,omitempty"`
	Tier           string `json:"tier,omitempty"`
	Replacement    string `json:"replacement,omitempty"`
	Note           string `json:"note,omitempty"`
}

// RemapReport is the full diff a mapping pass starts from.
type RemapReport struct {
	Generated     string       `json:"generated"`
	LibrarySource string       `json:"library_source"`
	MapSource     string       `json:"map_source"`
	Library       int          `json:"library"`
	Mapped        int          `json:"mapped"`
	Unmapped      int          `json:"unmapped"`
	Stale         int          `json:"stale"`
	Aliased       int          `json:"aliased"`
	Retired       int          `json:"retired"`
	Custom        int          `json:"custom"`
	Items         []ReportItem `json:"items"`
}

// BuildRemapReport diffs a mapping against a library and the catalogue id
// set. Name keys use the same normalization as Mapping.Lookup (lower-case,
// trimmed); openGym ids use idString (integers zero-padded to width 4,
// strings verbatim), so a map entry hits the catalogue exactly the way the
// converter does. Items come back in ReportSections order, then by name.
func BuildRemapReport(m *Mapping, lib []LibraryExercise, ids *CatalogueIDs, generated, librarySource, mapSource string) *RemapReport {
	rep := &RemapReport{
		Generated:     generated,
		LibrarySource: librarySource,
		MapSource:     mapSource,
		Library:       len(lib),
	}
	if m == nil {
		m = &Mapping{}
	}
	rep.Mapped = m.MappedCount()

	// The library keys, first occurrence wins (the fetch dedupes by id, but
	// two tabs could carry the same name).
	libKeys := make(map[string]LibraryExercise, len(lib))
	for _, e := range lib {
		k := strings.ToLower(strings.TrimSpace(e.Name))
		if k == "" {
			continue
		}
		if _, seen := libKeys[k]; !seen {
			libKeys[k] = e
		}
	}

	// Every name the map knows — including customs, which stay out of the
	// lookup index. A library name absent from this set is unmapped.
	known := make(map[string]bool, len(m.Entries))
	for _, e := range m.Entries {
		k := strings.ToLower(strings.TrimSpace(e.SpeedianceName))
		if k != "" {
			known[k] = true
		}
	}
	for _, e := range lib {
		k := strings.ToLower(strings.TrimSpace(e.Name))
		if k == "" || known[k] {
			continue
		}
		note := ""
		if e.IsCustom {
			note = "custom-tab exercise"
		}
		rep.Items = append(rep.Items, ReportItem{
			Section: SectionUnmapped, SpeedianceID: e.ID, SpeedianceName: e.Name,
			Muscle: e.Muscle, Tab: e.Tab, Note: note,
		})
	}

	for _, e := range m.Entries {
		name := e.SpeedianceName
		k := strings.ToLower(strings.TrimSpace(name))
		var key string
		if len(e.OpenGymID) > 0 && string(e.OpenGymID) != "null" {
			key = idString(e.OpenGymID)
			if !ids.HasID(key) {
				if r, ok := ids.Replacement(key); ok {
					rep.Items = append(rep.Items, ReportItem{
						Section: SectionAliased, SpeedianceID: e.SpeedianceID, SpeedianceName: name,
						Muscle: e.Muscle, OpenGymID: key, OpenGymName: e.OpenGymName,
						Tier: e.Tier, Replacement: r, Note: e.Note,
					})
				} else {
					rep.Items = append(rep.Items, ReportItem{
						Section: SectionStale, SpeedianceID: e.SpeedianceID, SpeedianceName: name,
						Muscle: e.Muscle, OpenGymID: key, OpenGymName: e.OpenGymName,
						Tier: e.Tier, Note: e.Note,
					})
				}
			}
		} else {
			rep.Items = append(rep.Items, ReportItem{
				Section: SectionCustom, SpeedianceID: e.SpeedianceID, SpeedianceName: name,
				Muscle: e.Muscle, Tier: e.Tier, Note: e.Note,
			})
		}
		// Retirement is orthogonal to the id findings: a custom (or any
		// other) entry whose name left the library still gets a row.
		if k != "" {
			if _, inLib := libKeys[k]; !inLib {
				rep.Items = append(rep.Items, ReportItem{
					Section: SectionRetired, SpeedianceID: e.SpeedianceID, SpeedianceName: name,
					Muscle: e.Muscle, OpenGymID: key, OpenGymName: e.OpenGymName,
					Tier: e.Tier, Note: e.Note,
				})
			}
		}
	}

	counts := map[string]int{}
	for i := range rep.Items {
		counts[rep.Items[i].Section]++
	}
	rep.Unmapped = counts[SectionUnmapped]
	rep.Stale = counts[SectionStale]
	rep.Aliased = counts[SectionAliased]
	rep.Retired = counts[SectionRetired]
	rep.Custom = counts[SectionCustom]

	sort.SliceStable(rep.Items, func(i, j int) bool {
		a, b := rep.Items[i], rep.Items[j]
		if a.Section != b.Section {
			return sectionRank(a.Section) < sectionRank(b.Section)
		}
		na := strings.ToLower(a.SpeedianceName)
		nb := strings.ToLower(b.SpeedianceName)
		if na != nb {
			return na < nb
		}
		return a.SpeedianceID < b.SpeedianceID
	})
	return rep
}

func sectionRank(s string) int {
	for i, sec := range ReportSections {
		if sec == s {
			return i
		}
	}
	return len(ReportSections)
}
