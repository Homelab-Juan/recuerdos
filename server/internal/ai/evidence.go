// evidence.go — the M4 evidence knowledge base (ADR 0029 D5): the
// upstream research claims and sources behind every number the coach
// gives. The KB is GLOBAL content — research is not personal data, the
// tables carry no household/owner columns, both principals see the same
// KB (the two-principal test asserts it). The seed is a curated SUBSET
// of the upstream research: every result carries the coverage label
// (manifest.json), an empty or partial search is a coverage gap, never
// a verdict (the M1a honesty vocabulary).
//
// The tools are harness-native (like the memory plane): the
// HarnessStore executes them, no registry does. Copyright discipline
// (owner decision 2026-12-30 #5): the source texts are never ingested
// (the raw fields are pointers to files upstream does not redistribute
// either); each source carries a redistribution flag ('full-text' when
// a pmcid marks an open-access candidate, else 'quotes-only') that the
// tools and exports enforce; a quotation is capped at 200 words — the
// generator fails on a violation, the read path truncates defensively
// and SAYS so. A claim summary carries at most two quotations; the
// schema holds one (the cap is documented for future multi-quote ports).
package ai

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	"recuerdos/internal/training"
)

//go:embed evidence/seed/manifest.json
var evidenceManifestFS embed.FS

// evidenceQuoteWordLimit is the quotation cap (owner decision #5):
// ≤200 words per quotation. The generator enforces it at seed time;
// the read path clamps defensively and labels the match.
const evidenceQuoteWordLimit = 200

const (
	evidenceSearchMaxLimit     = 20
	evidenceSearchDefaultLimit = 8
)

// ---------- the coverage manifest (the generator's honesty data) ----------

// evidenceManifest mirrors server/internal/ai/evidence/seed/
// manifest.json — the generator's record of what the seed selected and
// of the upstream totals it was selected from. The tool results label
// every payload with it: coverage facts ride the data, never a magic
// constant in the serving code.
type evidenceManifest struct {
	Upstream struct {
		Repo    string `json:"repo"`
		Commit  string `json:"commit"`
		Fetched string `json:"fetched"`
		Totals  struct {
			Claims    int            `json:"claims"`
			Sources   int            `json:"sources"`
			Contested int            `json:"contested"`
			Topics    map[string]int `json:"topics"`
		} `json:"totals"`
	} `json:"upstream"`
	Seed struct {
		FullPort     bool           `json:"full_port"`
		TargetClaims *int           `json:"target_claims"`
		Claims       int            `json:"claims"`
		Sources      int            `json:"sources"`
		Contested    int            `json:"contested"`
		Topics       map[string]int `json:"topics"`
		Rules        []string       `json:"rules"`
	} `json:"seed"`
}

var (
	evidenceManifestOnce   sync.Once
	evidenceManifestData   evidenceManifest
	evidenceManifestParsed bool
)

func loadEvidenceManifest() evidenceManifest {
	evidenceManifestOnce.Do(func() {
		raw, err := evidenceManifestFS.ReadFile("evidence/seed/manifest.json")
		if err != nil {
			return
		}
		var m evidenceManifest
		if err := json.Unmarshal(raw, &m); err != nil {
			return
		}
		evidenceManifestData = m
		evidenceManifestParsed = true
	})
	return evidenceManifestData
}

// evidenceCoverageLabel renders the completeness coverage fact for a
// tool result: what the KB holds against the upstream research, so an
// empty or partial search reads as a coverage gap, never a verdict.
// A missing/unparsable manifest yields NO label (honest absence — the
// serving code never invents counts).
func evidenceCoverageLabel() map[string]any {
	m := loadEvidenceManifest()
	if !evidenceManifestParsed || m.Seed.Claims == 0 || m.Upstream.Totals.Claims == 0 {
		return nil
	}
	short := strings.TrimPrefix(m.Upstream.Repo, "https://github.com/")
	if m.Seed.FullPort {
		return map[string]any{"coverage": fmt.Sprintf(
			"full port — %d claims / %d sources (upstream %s@%s)",
			m.Seed.Claims, m.Seed.Sources, short, m.Upstream.Commit)}
	}
	return map[string]any{"coverage": fmt.Sprintf(
		"seeded subset — %d of %d upstream claims, %d of %d sources (upstream %s@%s); "+
			"an empty or partial search is a coverage gap, never a verdict",
		m.Seed.Claims, m.Upstream.Totals.Claims,
		m.Seed.Sources, m.Upstream.Totals.Sources, short, m.Upstream.Commit)}
}

// evidenceTopics is the upstream topic set (topics.json prefixes — the
// drift test pins it against the manifest). The search's topic filter
// is an enum: a typo fails validation, never an empty result set.
var evidenceTopics = []string{"SAF", "POP", "STR", "END", "CLB", "MON", "NUT", "BEH"}

func evidenceTopicSet() map[string]bool {
	out := make(map[string]bool, len(evidenceTopics))
	for _, t := range evidenceTopics {
		out[t] = true
	}
	return out
}

// ---------- the wire types ----------

// AiEvidenceSource is one research source: citation metadata, the
// evidence level, the supersession pointer and the per-source
// redistribution flag. The source TEXT is never stored (the upstream
// raw fields are pointers; ADR 0029 D5).
type AiEvidenceSource struct {
	Key            string `json:"key"`
	Title          string `json:"title"`
	Authors        string `json:"authors,omitempty"`
	Year           *int   `json:"year,omitempty"`
	Venue          string `json:"venue,omitempty"`
	DOI            string `json:"doi,omitempty"`
	PMID           string `json:"pmid,omitempty"`
	PMCID          string `json:"pmcid,omitempty"`
	URL            string `json:"url,omitempty"`
	Level          string `json:"level,omitempty"`
	Practitioner   bool   `json:"practitioner,omitempty"`
	MetaVerified   string `json:"meta_verified,omitempty"`
	SupersededKey  string `json:"superseded_key,omitempty"`
	Note           string `json:"note,omitempty"`
	Redistribution string `json:"redistribution"`
}

// AiEvidenceClaim is one research claim: the structured summary, the
// numbers and population it speaks for, the contested flag, and the
// short attributed quotation (≤200 words — clamped with a label).
type AiEvidenceClaim struct {
	ID             string `json:"id"`
	Topic          string `json:"topic"`
	SourceKey      string `json:"source_key"`
	Summary        string `json:"summary"`
	Number         string `json:"number,omitempty"`
	Population     string `json:"population,omitempty"`
	Contested      bool   `json:"contested"`
	UsedFor        string `json:"used_for,omitempty"`
	Quote          string `json:"quote,omitempty"`
	QuoteTruncated bool   `json:"quote_truncated,omitempty"`
	QuoteRef       string `json:"quote_ref,omitempty"`
	CheckLabel     string `json:"check_label,omitempty"`
}

// EvidenceMatchSource is the source metadata a search match carries —
// enough to attribute (key/title/year/level/links/supersession/
// redistribution); the full source (authors, note, raw pointers) rides
// evidence.get.
type EvidenceMatchSource struct {
	Key            string `json:"key"`
	Title          string `json:"title"`
	Year           *int   `json:"year,omitempty"`
	Level          string `json:"level,omitempty"`
	URL            string `json:"url,omitempty"`
	DOI            string `json:"doi,omitempty"`
	SupersededKey  string `json:"superseded_key,omitempty"`
	Redistribution string `json:"redistribution"`
}

// EvidenceMatch is one search hit: the claim fields + source summary.
// Contested is always present (false included) — "presented contested"
// needs the flag either way.
type EvidenceMatch struct {
	ID             string              `json:"id"`
	Topic          string              `json:"topic"`
	Summary        string              `json:"summary"`
	Number         string              `json:"number,omitempty"`
	Population     string              `json:"population,omitempty"`
	Contested      bool                `json:"contested"`
	UsedFor        string              `json:"used_for,omitempty"`
	Quote          string              `json:"quote,omitempty"`
	QuoteTruncated bool                `json:"quote_truncated,omitempty"`
	Source         EvidenceMatchSource `json:"source"`
}

// EvidenceSearchInput scopes one evidence.search call.
type EvidenceSearchInput struct {
	Query     string
	Topic     string // "" = any; else one of evidenceTopics
	Contested *bool  // nil = any; else the exact flag
	Limit     int    // clamped to 1..evidenceSearchMaxLimit
}

// ---------- the store (harness-native reads) ----------

const evidenceSelectCols = `c.id, c.topic, c.source_key, c.summary, c.number, c.population,
	c.contested, c.used_for, c.quote, c.quote_ref, c.check_label,
	s.key, s.title, s.year, s.level, s.url, s.doi, s.superseded_key, s.redistribution`

const evidenceJoin = `FROM ai_evidence_claims c JOIN ai_evidence_sources s ON s.key = c.source_key`

func scanEvidenceMatch(scanner interface{ Scan(...any) error }) (EvidenceMatch, error) {
	var (
		m                                                               EvidenceMatch
		claim                                                           AiEvidenceClaim
		srcKey, srcTitle, srcLevel, srcURL, srcDOI, srcSuper, srcRedist string
		year                                                            sql.NullInt64
		quote, quoteRef, checkLabel                                     string
		summary, number, population, usedFor                            string
		contested                                                       int
	)
	err := scanner.Scan(&claim.ID, &claim.Topic, &claim.SourceKey, &summary, &number,
		&population, &contested, &usedFor, &quote, &quoteRef, &checkLabel,
		&srcKey, &srcTitle, &year, &srcLevel, &srcURL, &srcDOI, &srcSuper, &srcRedist)
	if err != nil {
		return EvidenceMatch{}, err
	}
	m = EvidenceMatch{
		ID: claim.ID, Topic: claim.Topic, Summary: summary, Number: number,
		Population: population, Contested: contested != 0, UsedFor: usedFor,
		Quote: quote, Source: EvidenceMatchSource{
			Key: srcKey, Title: srcTitle, Level: srcLevel, URL: srcURL,
			DOI: srcDOI, SupersededKey: srcSuper, Redistribution: srcRedist,
		},
	}
	if year.Valid {
		y := int(year.Int64)
		m.Source.Year = &y
	}
	m.Quote, m.QuoteTruncated = clampEvidenceQuote(m.Quote)
	return m, nil
}

// clampEvidenceQuote enforces the 200-word quotation cap defensively:
// an over-long stored quote (a future port's drift) truncates at the
// cap and SAYS so — never a silent cut.
func clampEvidenceQuote(q string) (string, bool) {
	words := strings.Fields(q)
	if len(words) <= evidenceQuoteWordLimit {
		return q, false
	}
	return strings.Join(words[:evidenceQuoteWordLimit], " ") + " …(quote truncated at the 200-word cap)", true
}

// SearchEvidence runs one bounded search: the query matches claim
// summaries, quotations, uses, populations and numbers through the
// FTS5 index (M5: the document corpus joins the house discipline —
// the tokenised OR expression, bm25 ranking WITHIN the prefiltered
// set, deterministic tie-break), the optional topic/contested filters
// narrow it (the prefilter runs BEFORE ranking/limit), and an exact
// claim ID still matches directly (the equality branch; ID hits order
// first). Column weights: the claim summary is the document's primary
// text, the quotation the attributed evidence; uses/populations are
// context and numbers a data point. Returns the matches and the TOTAL
// (the truncation basis — the envelope labels it honestly).
func (s *HarnessStore) SearchEvidence(ctx context.Context, p training.Principal, in EvidenceSearchInput) ([]EvidenceMatch, int, error) {
	limit := in.Limit
	if limit <= 0 || limit > evidenceSearchMaxLimit {
		limit = evidenceSearchDefaultLimit
	}
	match, ok := ftsExpression(in.Query)
	if !ok {
		return nil, 0, nil
	}
	idPattern := strings.ToLower(strings.TrimSpace(in.Query))
	// The FTS match lives in its OWN subquery (the fts5 MATCH needs a
	// pure match context — an OR disjunct at the top level loses it);
	// the outer WHERE keeps the exact-ID equality branch and the
	// topic/contested prefilter. ID-only hits carry a NULL score: the
	// ID-first ordering disjunct separates them before bm25 runs.
	join := evidenceJoin + `
		LEFT JOIN (SELECT claim_id,
			bm25(ai_evidence_fts, 4.0, 3.0, 2.0, 2.0, 1.0) AS score
			FROM ai_evidence_fts WHERE ai_evidence_fts MATCH ?) f
		ON f.claim_id = c.id`
	var (
		where []string
		args  = []any{match}
	)
	where = append(where, `(f.claim_id IS NOT NULL OR lower(c.id) = ?)`)
	args = append(args, idPattern)
	if in.Topic != "" {
		where = append(where, "c.topic = ?")
		args = append(args, in.Topic)
	}
	if in.Contested != nil {
		where = append(where, "c.contested = ?")
		args = append(args, boolToInt(*in.Contested))
	}
	whereSQL := strings.Join(where, " AND ")

	var total int
	if err := s.DB.QueryRowContext(ctx,
		`SELECT COUNT(*) `+join+` WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT `+evidenceSelectCols+` `+join+` WHERE `+whereSQL+`
		ORDER BY (lower(c.id) = ?) DESC, f.score ASC, c.id ASC
		LIMIT ?`,
		append(append([]any{}, args...), idPattern, limit)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var out []EvidenceMatch
	for rows.Next() {
		m, err := scanEvidenceMatch(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	return out, total, nil
}

// GetEvidenceClaim fetches one claim with its FULL source metadata.
// Not found (nil, nil) is a coverage fact, never an error: the id may
// simply not be in the seeded subset.
func (s *HarnessStore) GetEvidenceClaim(ctx context.Context, p training.Principal, id string) (*AiEvidenceClaim, *AiEvidenceSource, error) {
	row := s.DB.QueryRowContext(ctx, `
		SELECT `+evidenceSelectColsFull+` `+evidenceJoin+` WHERE c.id = ?`, id)
	claim, source, ok, err := scanEvidenceFull(row)
	if err != nil || !ok {
		return nil, nil, err
	}
	return claim, source, nil
}

// GetEvidenceSource fetches one source with the IDs of the claims it
// backs (ordered). Not found (nil, nil) is a coverage fact.
func (s *HarnessStore) GetEvidenceSource(ctx context.Context, p training.Principal, key string) (*AiEvidenceSource, []string, error) {
	row := s.DB.QueryRowContext(ctx, `
		SELECT `+evidenceSelectColsSource+` FROM ai_evidence_sources WHERE key = ?`, key)
	var (
		src                 AiEvidenceSource
		year                sql.NullInt64
		authors, venue      string
		doi, pmid, pmcid    string
		url_, note          string
		level, metaVerified string
		supersededKey       string
		practitioner        int
	)
	err := row.Scan(&src.Key, &src.Title, &authors, &year, &venue, &doi, &pmid, &pmcid,
		&url_, &level, &practitioner, &metaVerified, &supersededKey, &note, &src.Redistribution)
	if err == sql.ErrNoRows {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	src.Authors, src.Venue, src.DOI, src.PMID, src.PMCID = authors, venue, doi, pmid, pmcid
	src.URL, src.Level, src.MetaVerified = url_, level, metaVerified
	src.Practitioner = practitioner != 0
	src.SupersededKey, src.Note = supersededKey, note
	if year.Valid {
		y := int(year.Int64)
		src.Year = &y
	}
	rows, err := s.DB.QueryContext(ctx,
		`SELECT id FROM ai_evidence_claims WHERE source_key = ? ORDER BY id ASC`, key)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	return &src, ids, nil
}

const evidenceSelectColsFull = `c.id, c.topic, c.source_key, c.summary, c.number, c.population,
	c.contested, c.used_for, c.quote, c.quote_ref, c.check_label,
	s.key, s.title, s.authors, s.year, s.venue, s.doi, s.pmid, s.pmcid, s.url,
	s.level, s.practitioner, s.meta_verified, s.superseded_key, s.note, s.redistribution`

const evidenceSelectColsSource = `key, title, authors, year, venue, doi, pmid, pmcid, url,
	level, practitioner, meta_verified, superseded_key, note, redistribution`

// scanEvidenceFull scans one claim+source row pair (evidence.get).
func scanEvidenceFull(row *sql.Row) (*AiEvidenceClaim, *AiEvidenceSource, bool, error) {
	var (
		claim                   AiEvidenceClaim
		src                     AiEvidenceSource
		year                    sql.NullInt64
		practitioner, contested int
	)
	err := row.Scan(&claim.ID, &claim.Topic, &claim.SourceKey, &claim.Summary,
		&claim.Number, &claim.Population, &contested, &claim.UsedFor, &claim.Quote,
		&claim.QuoteRef, &claim.CheckLabel,
		&src.Key, &src.Title, &src.Authors, &year, &src.Venue, &src.DOI, &src.PMID,
		&src.PMCID, &src.URL, &src.Level, &practitioner, &src.MetaVerified,
		&src.SupersededKey, &src.Note, &src.Redistribution)
	if err == sql.ErrNoRows {
		return nil, nil, false, nil
	}
	if err != nil {
		return nil, nil, false, err
	}
	claim.Contested = contested != 0
	claim.Quote, claim.QuoteTruncated = clampEvidenceQuote(claim.Quote)
	src.Practitioner = practitioner != 0
	if year.Valid {
		y := int(year.Int64)
		src.Year = &y
	}
	return &claim, &src, true, nil
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}
