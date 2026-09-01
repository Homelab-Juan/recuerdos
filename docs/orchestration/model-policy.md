# Model policy (normative)

Deterministic model dispatch for the orchestration kit. The policy speaks
in **tiers** and **agent ids**; concrete model IDs are a config seam (below).
Same plan file (complexity) + attempt number ⇒ same agent, every time, on
every machine.

## Tiers

| Tier | Definition | Used by |
| --- | --- | --- |
| STRONG | strongest available model, xhigh reasoning | Orchestrator (primary session); Reviewer attempt ≥ 2 |
| HIGH | high reasoning | Planner; Designer; Reviewer attempt 1; Builder complexity high (rework cap) |
| MED | medium reasoning | Builder default (complexity medium) |
| LOW | cheap model, minimal reasoning | Builder complexity low |

## Model IDs (config seam)

Model IDs are configured per runtime adapter — in the agent-variant
frontmatter created by task `agent-contracts-v1`. Luna remains the default
model for every role and tier unless an explicit role or scope override is
listed below. When the catalog changes, update this table and the variant
frontmatter in the same commit.

| Tier | Default model ID |
| --- | --- |
| STRONG | `github-copilot/gpt-5.6-luna` |
| HIGH | `github-copilot/gpt-5.6-luna` |
| MED | `github-copilot/gpt-5.6-luna` |
| LOW | `github-copilot/gpt-5.6-luna` |

### Model catalog

| Model key | Runtime model ID | Availability |
| --- | --- | --- |
| `luna` | `github-copilot/gpt-5.6-luna` | configured |
| `gemini` | `github-copilot/gemini-3.7-flash` | configured |

### Role and scope overrides

Overrides are opt-in. If no override matches, the tier default applies.

| Scope | Agent/role | Phase | Model key |
| --- | --- | --- | --- |
| global | `designer` | DESIGN | `gemini` |
| `ui` sub-envelope | `builder` | BUILD | `gemini` |

## Complexity criteria (fixed)

Planner assigns `complexity: low|medium|high` in the plan file (final
source); the task contract may pin it up front (the `complexity:` field
added to the `CONTROL.md` metadata block by task `orchestrator-loop`).

| Factor | high | medium | low |
| --- | --- | --- | --- |
| Files touched | ≥ 10 | 3–9 | ≤ 2 |
| New abstractions | shared across ≥ 2 domains | one, in one domain | none |
| Sync / Convex | write-path or schema change | read-path only | none |
| New UI pattern | new screen/modal pattern | extension of an existing pattern | none |
| i18n surface | > 15 new keys | 6–15 new keys | ≤ 5 new keys |

Rule: take the highest tier any factor reaches — any single `high` ⇒ high;
else any `medium` ⇒ medium; else low.

## Dispatch table (the lookup)

| Phase | Attempt | Complexity | Agent | Tier |
| --- | --- | --- | --- | --- |
| PLAN | any | — | `planner` | HIGH |
| DESIGN | any | — (only when `needsDesign: yes`) | `designer` | HIGH |
| REVIEW | 1 | — | `reviewer` | HIGH |
| REVIEW | ≥ 2 | — | `reviewer-strong` | STRONG |
| BUILD | 1 | low | `builder-low` | LOW |
| BUILD | 1 | medium | `builder` | MED |
| BUILD | 1 | high, or any `risks:` high entry in the plan | `builder-strong` | HIGH |
| BUILD | 2 (rework) | any | one tier above the original, cap HIGH | — |

Risk rule: any `risks:` entry of severity `high` in the plan file forces at
least the HIGH tier for BUILD, regardless of the complexity factor (spec
§5). The Planner marks risk severity in the plan's `## Risks` section.
| primary session | — | — | `orchestrator` | STRONG |

## Budgets (per dispatch)

| Artifact | Cap | Dispatch input |
| --- | --- | --- |
| Plan file | 120 lines | ≤ 5 files, paths only |
| Design file | 150 lines | ≤ 5 files, paths only |
| Review file | 100 lines | spec files + `git diff base..worktree` |
| Builder report | 25 lines | ≤ 5 files, paths only |
| Dispatch envelope | 25 lines | see `CONTRACTS.md` §3 |

No conversation replay, ever. No content in the envelope (references only).

## Realization seam (runtime-specific; not part of the portable kit)

Kit documents stay runtime-agnostic (CONTRACTS.md §12 rule a); this section
is the only place a runtime is named. The runtime dispatches by **agent id**
(today: `task(subagent_type=<id>)` against files under `.opencode/agents/`;
other runtimes: their subagent primitive). Runtime files hold only permissions + model + a pointer to
`CONTRACTS.md` (thin adapters; shrinking them shrinks the stable cache
prefix, §6 of that file). If a future runtime supports per-dispatch model
override, only this realization layer changes — the tables above are
unchanged.
