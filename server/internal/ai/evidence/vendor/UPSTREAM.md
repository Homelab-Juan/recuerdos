# Vendored upstream research data — 0x2668/evidence-coach

- **Upstream**: https://github.com/0x2668/evidence-coach — "Evidence-based
  training coach skill for AI coding agents, with a verified knowledge base".
- **Commit vendored**: `ac8f8a7` (branch `master`), fetched 2026-12-30.
- **Layout**: `skills/evidence-coach/research/` — `claims/*.jsonl`,
  `sources/*.jsonl`, `topics.json`, `PROTOCOL.md` (the claim protocol the
  upstream authors applied), `LICENSE` (MIT).

## Licenses (upstream README)

> Code is MIT. Project text is CC BY 4.0. Quotes in
> `skills/evidence-coach/research/claims/` remain under their publishers'
> copyright.

The MIT/CC BY 4.0 licenses cover the upstream repository's code and text
ONLY. The quotations inside the claims remain under their publishers'
copyright: upstream does not redistribute the source texts, and neither do
we. The `raw` fields on claims and sources are POINTERS to source-text
files (e.g. `pmc_PMC12965823.txt`) that exist upstream but are not
vendored here — the KB stores citation metadata, structured claim summaries
and short attributed quotations only (ADR 0029 D5).

## Contents (as vendored)

- 614 claims (unique IDs) across 8 topics: SAF 90, POP 86, STR 74, END 70,
  CLB 73, MON 65, NUT 83, BEH 73. 124 claims flagged contested.
- 274 source rows / 267 unique keys (a source cited by two topics appears
  in both files; the generator dedupes by key).
- Evidence levels: meta-analysis 106, single study 55, expert opinion 42,
  consensus 71.
- 135 sources carry a pmcid (open-access candidate → the seed's
  redistribution flag "full-text"; the rest are "quotes-only" — the
  generator derives the flag, owner decision 2026-12-30 #5).

## Re-sync

```sh
git clone https://github.com/0x2668/evidence-coach /tmp/evidence-coach
cp /tmp/evidence-coach/skills/evidence-coach/research/claims/*.jsonl \
   server/internal/ai/evidence/vendor/claims/
cp /tmp/evidence-coach/skills/evidence-coach/research/sources/*.jsonl \
   server/internal/ai/evidence/vendor/sources/
cp /tmp/evidence-coach/skills/evidence-coach/research/{topics.json,PROTOCOL.md} \
   server/internal/ai/evidence/vendor/
cp /tmp/evidence-coach/LICENSE server/internal/ai/evidence/vendor/
node scripts/gen-evidence-seed.mjs        # regenerate the seed + migration
```

Update the commit hash above when re-syncing. A data refresh alone needs no
diff-ADR (the sync-opengym precedent, ADR 0026 D3); the BEHAVIOURAL gate for
knowledge changes is the M4 eval harness (ADR 0029 D6).