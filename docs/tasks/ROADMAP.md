# Recuerdos — Roadmap & Agent Operating Guide

Product backlog + house rules. Read it when choosing the next product feature
or when a request touches roadmap scope; `docs/tasks/INDEX.md` is the
canonical active-work state and this file does not replace it — keep filing
individual task contracts there (kebab-case filenames, one file per task).
This file holds the ordering and the house rules that sit above individual
tasks. It exists so a smaller/cheaper model can resume this work in a fresh
session without Juan having to re-explain decisions already made.

## House rules (earned the hard way — follow without being asked)

1. **English everywhere in code, comments, docs, commit messages.** Chat with
   Juan happens in Spanish; nothing that lands in the repo does.
2. **Close every open decision before implementation starts.** A task
   contract with an unresolved "your call" is an invitation to invent scope.
   If you're picking up a contract and find an unresolved choice in it, stop
   and flag it instead of guessing — don't proceed on an assumption.
3. **Data-level linkage across domains is fine. UI-level merging is not,
   unless explicitly asked for.** Example: a vet expense tagged with pet
   context inside a normal Finance transaction is fine. Rendering
   Entreno/Salud widgets inside the Finance screen without being asked is
   not — that exact mistake happened once already and was reverted.
4. **Reuse existing visual primitives. Do not invent new ones.** Before
   styling anything, check what Recurrentes/Patrimonio/Cuentas already use
   (`topSummaryWrapper`, `itemCard`, `metricsGrid`, `progressContainer`,
   `cardHeader`, `iconBadge` — see each screen's `StyleSheet.create` block
   and `shared/ui/components/`). Copy and adapt; don't design a parallel
   system.
5. **Every new user-facing string goes in both `i18n/es.ts` and
   `i18n/en.ts`.** No hardcoded literals in components, in either language.
6. **Never conclude a screen is broken from a `WebFetch` result alone.**
   `WebFetch` returns raw HTML without executing JS, so an empty result on
   this SPA is expected, not evidence of a bug. Ask for a real screenshot,
   or mark the result explicitly as unverified.
7. **Run the existing test suite before pushing, every time.** Report the
   pass count and any pre-existing failures explicitly, not just "tests
   pass."
8. **When architecture is genuinely ambiguous, do an investigation-only
   pass first** — zero file edits, a Markdown report ending in an explicit
   "open questions" section. Juan and Claude decide together outside the
   coding session; the task contract gets written afterward with those
   decisions already locked in. Don't skip straight to implementation on an
   architecturally ambiguous brief.
9. **Prefer sequencing that reuses cheaper, already-existing infrastructure
   first.** E.g., a feature that reuses existing category/store/transaction
   data goes before one that needs new schema and new UI patterns, all else
   equal.
10. **When removing something (a menu, a component's usage), prefer
    unwiring over deleting** unless the task says otherwise — stop rendering
    it, leave the file itself for a dedicated cleanup task later. Keeps
    diffs focused and reviewable.

## Locked roadmap, in order

Status legend: `[ ]` not speced yet · `[c]` contract written, ready to run ·
`[x]` shipped (append the commit hash when you close one out)

1. `[x] — shipped, commit dfc36c42` **Global navigation redesign** — fixed 5-tab bar (Home, Finanzas, Entreno, Salud, Hogar), hamburger menu removed, Finance's 5 internal sections become a horizontal chip row under the header instead of a second bottom bar. Contract: `docs/tasks/global-navigation-redesign.md`. This is the foundation everything else below sits on top of — do this one first.
2. `[x] — shipped, commit baddb1c8` **Calendar-month "Mes" view** — the
   Dashboard `Mes` calendar modal with shared monthly planning projection
   (`finance-budget-month-calendar` + `finance-account-monthly-funding`).
   Calendar-month semantics only; the true payroll-cycle version is
   deliberately deferred (item 7).
3. `[ ]` **Hogar → Mascotas** — vet/grooming expenses. Reuses existing
   Finance category/store/transaction linkage plus one lightweight "pet"
   entity for multi-pet attribution; deliberately NOT a new domain schema.
   Not yet speced.
4. `[ ]` **Hogar → Quehaceres** — household chores checklist, no financial
   data involved. Not yet speced.
5. **Rest of the Finance backlog**, order among these still open:
   - Goal monthly pace — required monthly contribution to hit a savings
     goal's target date. `financeGoals` schema already has
     `userMonthlyPace` and `estimatedGoalDayKey` columns ready — this is
     mostly a UI + calculation task, not a schema task. An earlier contract
     for this was drafted before the repo's real `docs/tasks/` convention
     was confirmed; re-file it properly (kebab-case, added to
     `docs/tasks/INDEX.md`) and verify against current
     `goalRepository.ts`/`goalProgress.ts` state before picking it up.
   - Wishlist/Extras — lives inside the Hogar tab (not a 6th Finance chip;
     it has no recurring/goal mechanics of its own).
    - Bill/payment due-date calendar view — pure aggregation over existing
      `finance_recurring` + loan amortization + transaction data, no new
      schema. `finance-calendar-density-redesign` is now closed (`638dedc4`),
      so the calendar-cell code path is free to build on.
6. `[ ]` **Hogar → Despensa** — pantry inventory with unit costs, aimed at
   estimating meal costs. Biggest lift of everything in Hogar (closer to a
   small inventory-management feature than a simple tracker) — deliberately
   last, after Mascotas/Quehaceres have been live long enough to know if
   the Hogar tab is actually getting used.
7. `[ ]` **Payroll-cycle vs. calendar-month architecture investigation** —
   investigation only, not implementation. "Month" boundary logic is
   currently spread across `lib/finance/budgetMath.ts`,
   `lib/repositories/finance/budgetEngine.ts`, and
   `lib/repositories/finance/recurringRepository.ts` with two duplicated
   `shiftMonth` copies and no single chokepoint — `financeRecurring`
   already has an underused `cycleStartDayKey`/`cycleEndDayKey` primitive
   that's closer to what payroll cycles need. Deliberately last; revisit
   once the rest of this list is closer to done.

## How to pick up the next piece of work

1. Read the roadmap above top to bottom. Find the first `[ ]` or `[c]`
   item.
2. If it's `[ ]` (no contract yet), stop — say so and wait. Writing task
   contracts for ambiguous product work is Claude's job in conversation
   with Juan, not something to improvise from this summary alone.
3. If it's `[c]` (contract ready), run it through the normal
   Planner → Builder → Reviewer → commit cycle, following the house rules
   above.
4. After committing and pushing, come back to this file and flip the item
   to `[x] — shipped, commit <hash>` so the next session doesn't redo the
   work or lose track of what's done.
5. If a task reveals that a later roadmap item's assumptions are wrong
   (e.g. a file described here no longer matches reality), note the
   mismatch in your final report rather than silently adjusting the
   roadmap — that's a fact worth surfacing to Juan and Claude, not a
   silent fix.
