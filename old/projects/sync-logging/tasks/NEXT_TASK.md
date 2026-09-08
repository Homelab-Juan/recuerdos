# NEXT_TASK — entry point for an implementing session

Read this file first, then do exactly what it says. Do not start coding until you have
found and opened your assigned task file.

## Instructions

1. Open `docs/projects/sync-logging/tasks/README.md` and read the task table.
2. Find the **first** task (lowest number) whose Status is `TODO` **and** whose
   Preconditions are all `DONE` (a precondition counts as DONE if that task's Status is
   `DONE`; if a precondition is blank/`—`, it is satisfied).
3. Open that task's file (e.g. `docs/projects/sync-logging/tasks/04-cycle-context-wrapper.md`).
   Implement it by following its **Goal**, **Steps**, and **Acceptance criteria**.
4. When the task is complete and all its acceptance criteria pass:
   - Set the `Status:` field at the top of **that task file only** to `DONE` (or `IN_PROGRESS`
     while you work, then `DONE`; use `BLOCKED` + a note if you cannot proceed).
   - Fill the `Note:` field with a one-line summary (e.g. `DONE — commit abc123` or
     `BLOCKED — needs decision on X`).
   - Update the matching row in `docs/projects/sync-logging/tasks/README.md`'s Status column to match.
5. **Do NOT touch any other task file.** Do not edit `00-plan.md`. Do not start the next task —
   this session is for exactly one task.

## Rules

- Work only in the file(s) your task's Context/Steps mention. If a step needs a file from
  another task that isn't DONE, stop and set `Status: BLOCKED` with a note explaining why.
- Run the task's stated verification commands (e.g. `npx tsc --noEmit`, `npm run test -- --run <file>`,
  `npm run lint`) before marking DONE.
- Commit only if the task file says to; otherwise leave changes uncommitted with your note.
