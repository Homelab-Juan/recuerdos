# Task: Document Recuerdos' real architecture (read-only)

## Goal

Do NOT refactor, do NOT fix anything, do NOT judge whether the code is good or bad. Only describe precisely what exists today in the repo, one domain at a time, following the template in `docs/architecture/_TEMPLATE.md`.

## Scope for this task (pick ONE domain per agent session)

Domains pending documentation (check off as completed):

- [ ] sync (high priority — it's the cross-cutting layer, documenting it first makes everything else easier)
- [ ] finance
- [ ] fitness
- [ ] health
- [ ] hogar
- [ ] social

## Instructions for the agent

1. Read `docs/architecture/_TEMPLATE.md` — that's the EXACT structure you must produce. Don't add or remove sections.
2. Explore the assigned domain's code. Use the folder tree, imports, and (if present) this repo's existing cognee knowledge graph before reading files blindly one by one.
3. Fill in every template section with what you ACTUALLY find in the code, not with what old docs or task-files say it "should" do. If there's a contradiction between previously documented behavior and the current code, note it in section 6 (Open questions) — don't resolve it yourself.
4. The Mermaid diagram in section 3 must reflect the real data flow you see in the code (who calls whom), not a generic "how it should be" diagram.
5. Save the result to `docs/architecture/<domain>.md`.
6. When done, update the checklist above and add the new doc to the links list in `docs/architecture/OVERVIEW.md`.
7. Don't touch any file outside `docs/architecture/` and `docs/tasks/audit-architecture-kickoff.md` (only to check the checkbox).

## Definition of done for this task

- The file `docs/architecture/<domain>.md` exists and follows the full template.
- The "Open questions" section has real content (if there truly are no doubts, that's fine, but unlikely on a first pass).
- This file's checklist is up to date.

## Next step (not part of this task, for reference)

Once all 6 domains are documented, Juan reviews the full set (can be passed as a zip to a strong model for a combined read) and decides, with the real map in front of him, whether a big refactor is needed, a surgical one by zone, or whether the pushback against the project was more about lack of visibility than actual architecture problems.
