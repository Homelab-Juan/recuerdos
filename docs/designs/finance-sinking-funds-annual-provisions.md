# Design: Annual Sinking Funds & Monthly Provisioning Quotas

## Decisions

- Use virtual reservations and explicit monthly funding rows. Funding never creates transactions or changes account balances.
- Each v1 fund has one designated visible savings account; inaccessible accounts remain readable and report `account_unavailable`.
- Represent recurrence as `annual` or `semi_annual` plus a canonical next due date.
- Support fixed annual (`amount / 12`) and due-date (`remaining / inclusive months`) quotas. Quotas are month-based, non-negative, and past-due targets require explicit catch-up.
- Funding is an idempotent upsert by fund and month; excess is overfunding and never rolls automatically.
- Coverage is `covered`, `partial`, `uncovered`, or `not_required`, calculated from local savings capacity net of other reservations without subtracting the current fund twice.

## Architecture

```text
WealthScreen -> useSinkingFunds -> sinkingFundRepository -> SQLite -> sync queue -> Convex
```

Add local/Convex sinking-fund and monthly-funding tables with user/updatedAt
indexes. Use client-generated UUIDs, existing FK resolution, write-queue
patterns, and complete sync registration including pull, apply, deletion, and
ID remapping. Keep calculation code free of UI, SQLite, Convex, and network
imports. Keep repositories free of `convex/` imports.

## Interfaces

- `sinkingFundRepository.list/getById/create/update/archive/delete`
- `sinkingFundRepository.listFunding/setFunding`
- `calculateMonthlyQuota(input)`
- `buildSinkingFundTimeline(funds, year, today, fundingByFund)`
- `calculateSinkingFundProgress(target, funded)`
- `calculateCoverage(required, available)`
- `useSinkingFunds(options?)`

## Data Flow

The hook loads local funds, funding rows, savings balances, and categories,
retains stale data during refresh, and invalidates from the existing write
counter. The Wealth UI renders localized, themed timeline, tracker, and form
sheet components. The tracker calls `setFunding`; it never calls transaction
or Convex APIs. The form validates name, positive amount, schedule, quota mode,
date, savings account, and optional category, with explicit archive/delete
confirmation.

## Validation

Cover quota edge cases (zero, invalid, current month, past due, boundaries),
annual/semi-annual expansion without duplicates, progress and coverage states,
user scoping, duplicate prevention, funding upsert/removal, sync CRUD and FK
remapping, local-first hook behavior, localization, theme, accessibility,
keyboard-safe sheets, and preservation of existing Wealth sections.

## Risks

- Date/cadence ambiguity can create duplicate or missing occurrences.
- Coverage can double-count existing goal or emergency reservations.
- Sync must register both tables across every local and Convex surface.
- WealthScreen integration risks regressions because the screen is already large.
- Shared-account visibility must follow existing emergency-fund rules.
