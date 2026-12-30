package cli

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strconv"
	"time"

	"github.com/spf13/cobra"

	"github.com/stozo04/speediance-cli/v2/internal/opengym"
	"github.com/stozo04/speediance-cli/v2/internal/template"
)

// newRemapReportCmd implements `remap-report` — the freshness diff behind an
// ADR 0022 D3 mapping pass (the map is curated by explicit passes, never by
// the converter). It diffs the Speediance library (live rich catalog, or a
// dump via --library) against the embedded exercise map and the embedded
// openGym catalogue id set, and classifies every finding: unmapped, stale,
// aliased, retired, custom. Read-only: it writes nothing unless --csv names
// an artifact.
func newRemapReportCmd(app *App) *cobra.Command {
	var (
		libraryPath string
		mapPath     string
		csvPath     string
		asJSON      bool
	)
	cmd := &cobra.Command{
		Use:   "remap-report",
		Short: "Diff the exercise library against the openGym exercise map",
		Long: "remap-report lists what a mapping pass (ADR 0022 D3) must curate:\n" +
			"library names the map does not know (unmapped), map entries whose openGym id\n" +
			"left the catalogue (stale) or the alias table replaced (aliased), map entries\n" +
			"whose Speediance name left the library (retired), and the known customs.\n" +
			"Read-only: nothing is written unless --csv names an artifact.",
		Args: cobra.NoArgs,
		RunE: runE(func(cmd *cobra.Command, _ []string) error {
			var lib []template.ExerciseDetail
			librarySource := "live"
			if libraryPath != "" {
				// A dump decodes into the same rich shape (the frozen four-field
				// library.json is a strict subset — extra fields stay zero).
				data, err := os.ReadFile(libraryPath)
				if err != nil {
					return fmt.Errorf("read library file: %w", err)
				}
				if err := json.Unmarshal(data, &lib); err != nil {
					return fmt.Errorf("parse library file: %w", err)
				}
				librarySource = libraryPath
			} else {
				client, cfg, err := app.apiClient(true)
				if err != nil {
					return err
				}
				live, err := template.FetchLibraryDetails(cmd.Context(), client, cfg.DeviceType)
				if err != nil {
					return err
				}
				app.saveToken(cfg, client)
				lib = live
				librarySource = fmt.Sprintf("live (device_type=%d)", cfg.DeviceType)
			}

			m, err := opengym.LoadMapping(mapPath)
			if err != nil {
				return err
			}
			mapSource := "embedded"
			if mapPath != "" {
				mapSource = mapPath
			}
			ids, err := opengym.LoadCatalogueIDs("")
			if err != nil {
				return err
			}

			rows := make([]opengym.LibraryExercise, 0, len(lib))
			for _, e := range lib {
				rows = append(rows, opengym.LibraryExercise{
					ID: e.ID, Name: e.Name, Muscle: e.Muscle, Tab: e.Tab, IsCustom: e.IsCustom,
				})
			}
			report := opengym.BuildRemapReport(m, rows, ids,
				time.Now().UTC().Format("2006-01-02"), librarySource, mapSource)

			stdout := cmd.OutOrStdout()
			if asJSON {
				if err := writeJSON(stdout, report); err != nil {
					return err
				}
			}
			if csvPath != "" {
				if err := writeRemapCSV(csvPath, report); err != nil {
					return err
				}
				fprintf(cmd.ErrOrStderr(), "Wrote %d report rows to %s\n", len(report.Items), csvPath)
			}
			if !asJSON {
				printRemapSummary(cmd.ErrOrStderr(), report)
			}
			return nil
		}),
	}
	cmd.Flags().StringVar(&libraryPath, "library", "",
		"read this library dump (rich or frozen shape) instead of fetching the live catalog")
	cmd.Flags().StringVar(&mapPath, "map", "",
		"exercise map to diff against (default: the embedded map)")
	cmd.Flags().StringVar(&csvPath, "csv", "",
		"also write the report as a CSV review artifact")
	cmd.Flags().BoolVar(&asJSON, "json", false,
		"print the full report as JSON on stdout")
	return cmd
}

// remapCSVHeader is the review artifact's column order.
var remapCSVHeader = []string{
	"section", "speediance_id", "speediance_name", "muscle", "tab",
	"opengym_id", "opengym_name", "tier", "replacement", "note",
}

// writeRemapCSV writes the report as a CSV review artifact (the pattern the
// earlier passes reviewed as exercise-map.csv).
func writeRemapCSV(path string, rep *opengym.RemapReport) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	w := csv.NewWriter(f)
	if err := w.Write(remapCSVHeader); err != nil {
		return err
	}
	for _, it := range rep.Items {
		row := []string{
			it.Section, strconv.FormatInt(it.SpeedianceID, 10), it.SpeedianceName,
			it.Muscle, it.Tab, it.OpenGymID, it.OpenGymName, it.Tier, it.Replacement, it.Note,
		}
		if err := w.Write(row); err != nil {
			return err
		}
	}
	w.Flush()
	return w.Error()
}

// printRemapSummary is the human view: counts on one line, then every finding
// under its section. Everything goes to stderr — stdout stays parseable.
func printRemapSummary(w io.Writer, rep *opengym.RemapReport) {
	fprintf(w, "remap report — library: %s, map: %s, catalogue ids: %s\n",
		rep.LibrarySource, rep.MapSource, rep.Generated)
	fprintf(w, "library %d exercises | mapped %d | unmapped %d | stale %d | aliased %d | retired %d | custom %d\n",
		rep.Library, rep.Mapped, rep.Unmapped, rep.Stale, rep.Aliased, rep.Retired, rep.Custom)
	for _, sec := range opengym.ReportSections {
		var items []opengym.ReportItem
		for _, it := range rep.Items {
			if it.Section == sec {
				items = append(items, it)
			}
		}
		if len(items) == 0 {
			continue
		}
		fprintf(w, "\n%s (%d):\n", sec, len(items))
		for _, it := range items {
			line := fmt.Sprintf("  [%d] %s", it.SpeedianceID, it.SpeedianceName)
			if it.OpenGymID != "" {
				line += fmt.Sprintf(" -> %s (%s)", it.OpenGymID, it.OpenGymName)
			}
			if it.Replacement != "" {
				line += fmt.Sprintf(" [replaced by %s]", it.Replacement)
			}
			if it.Note != "" {
				line += " — " + it.Note
			}
			fprintf(w, "%s\n", line)
		}
	}
}
