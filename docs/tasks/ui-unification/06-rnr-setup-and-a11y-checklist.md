# Task 06 — React Native Reusables setup + a11y checklist template

Status: **executed 2026-09-13** on `ui-unification/overnight-2026-09-13` (docs only). The
checklist template is `a11y-checklist-template.md`; the exact copy-paste procedure is §
"Reusables copy-paste procedure" below, and the execution record is at the end.

## Scope

- Set up React Native Reusables as a **copy-paste source for new web-exclusive views only**
  (never a dependency, never retrofitted onto existing screens). Depends only on task 01
  (stable engine); parallel-safe with tasks 02–05.
- Document the exact procedure: which primitives may be copied (and their `rn-primitives`
  peer requirements), where copied code lives (new web-only route directories, not `shared/ui`),
  how each copy is wired to the task-02 CSS-var bridge and theme tokens, and the a11y
  re-audit each copy gets (Reusables' 2026-07-02 portal a11y pass is a starting point, not a
  pass for our bar).
- Create `docs/tasks/ui-unification/a11y-checklist-template.md` (the template below is the
  minimum — expand, don't shrink): every view task (07–12) must cite it and file its completed
  copy with its verification.

## A11y checklist (minimum contents of the template)

- Axe: **zero violations** on the new route, in **both** themes, matching
  `NAVIGATION_ACCESSIBILITY_PLAN.md` acceptance (WCAG 2.1 AA; target sizes advisory).
- Landmarks/headings/skip-link/title/`lang` per C4; focus placement on route entry and modal
  focus restore per B5; controls expose role + accessible name (no role-less `div[tabindex]`,
  no unnamed icon-only buttons) per C2/C3; selection state via `aria-pressed`/`aria-checked`/
  `aria-current`, never colour alone, per B4; data views get programmatic alternatives
  (grid roles + named cells, or chart `role="img"` + summary/hidden table) per D1/D2; keyboard
  parity for every pointer/drag interaction per D3.

## Acceptance criteria

- A second agent can add one Reusables-based web view following only this file + the template,
  without touching `shared/ui` or any existing screen.
- Template file exists and view tasks 07–12 each reference it.
- Full suite green vs `critical-bugfixes-status.md` baseline (setup alone changes no behaviour).

## Reusables copy-paste procedure (this task's deliverable)

This is the exact procedure a view task (07–12) follows. A second agent can build one
Reusables-based web view from **this file + `a11y-checklist-template.md` alone**, without
touching `shared/ui` or any existing screen.

### Ground rules (from ADR 0004 §2 / `UI_FRAMEWORK_OPTIONS.md` §2)

- **Copy-paste, never a dependency.** Component source is copied into this repo.
  `react-native-reusables` is never added to `package.json` and never imported from a package.
- **New web-exclusive views only** — the six `DATA_INVENTORY.md` §6 observations 1–6, rendered
  on routes that have no native counterpart. Never Retrofit onto existing screens or native views
  and never paste into `shared/ui`.
- **Peer pin: `rn-primitives@1.4.0`** (released 2026-03-28). The Reusables portal accessibility
  pass merged **2026-07-02** is on `main`, i.e. *newer than the 1.4.0 release*; treat it as a
  starting point, not as a pass for our WCAG 2.1 AA bar. Re-check the release line and record the
  version actually used in the checklist's View record.

### One-time prerequisites (install on the first view that needs them)

Only the first copied component per dependency set pays this cost; later views reuse it.

1. Peer packages required by the manual Reusables setup:
   `npx expo install tailwindcss-animate class-variance-authority clsx tailwind-merge @rn-primitives/portal`
2. **Per-primitive peers.** Each pasted component's install block names its own
   `@rn-primitives/*` package (e.g. `button`/`text` → `@rn-primitives/slot`; `select` →
   `@rn-primitives/select`; `dialog` → `@rn-primitives/dialog`; `popover` →
   `@rn-primitives/popover`; `dropdown-menu` → `@rn-primitives/dropdown-menu`; `tooltip` →
   `@rn-primitives/tooltip`; `tabs` → `@rn-primitives/tabs`; `checkbox`/`switch`/`radio-group`/
   `progress`/`toggle-group`/`accordion`/`separator`/`avatar`/`label` similarly). Install exactly
   the peer the component's docs name — do not pre-install the whole set.
3. `lib/utils.ts` with the `cn` helper Reusables components import:
   `export function cn(...inputs) { return twMerge(clsx(inputs)) }` (`clsx` + `tailwind-merge`).
4. `components.json` for the Reusables CLI (`npx @react-native-reusables/cli@latest add <name>`,
   or manual copy). The CLI writes to `aliases.ui`; point that at the paste location chosen below
   (or use `add -p <path>` / copy by hand). Required keys: `style`, `tailwind.css: "global.css"`,
   `aliases.utils: "@/lib/utils"`.
5. `PortalHost` from `@rn-primitives/portal` is required by every overlay component. Mount it
   **inside the new web-only view's own layout**, never in an existing `_layout.tsx`, so no
   existing screen is touched.

### Where copied code lives (never `shared/ui`)

```text
app/<domain>/<view>.tsx                  # route entry — thin, web-only, no native nav entry
domains/<domain>/views/<view>/           # view composition + screen -> hook -> repository wiring
domains/<domain>/views/<view>/ui/        # copied Reusables primitives used by this view only
components/ui/                           # promotion target ONLY when >=2 new web views reuse a primitive
```

- The route entry stays thin (`AGENTS.md`: `screen -> hook -> repository -> SQLite`); domain
  behavior and reads live in `domains/`.
- Copied primitives are web-only. Do not import them from an existing/native screen; the only
  consumers are the new web view(s).
- Prefer the existing in-house kit for anything an existing screen already does. Reusables is for
  the new wide-screen web layouts, not for re-skinning.

### Wiring the copy to the task-02 bridge + theme tokens

The task-02 bridge (`global.css` `@theme inline` + `ThemeProvider.tsx:85-128`) exposes the
app's tokens as Tailwind utilities named `--color-*`. Reusables shadcn components use *different*
semantic class names, so **every copied class must be remapped** or it emits no CSS rule at all
(the same failure mode task 02b fixed). Mapping used by the copy:

| Reusables class | Our bridged utility | Note |
| --- | --- | --- |
| `bg-background` | `bg-background` | same name |
| `text-foreground` | `text-text` | no `--color-foreground` exists |
| `bg-card` / `text-card-foreground` | `bg-card` / `text-text` | |
| `bg-primary` / `text-primary-foreground` | `bg-primary` / `text-on-primary` | |
| `bg-secondary` / `text-secondary-foreground` | `bg-surface-container` / `text-text` | |
| `bg-muted` / `text-muted-foreground` | `bg-surface-container-low` / `text-subtext` | |
| `bg-accent` / `text-accent-foreground` | `bg-accent-soft` / `text-text` | `--color-accent` is a strong fill; use `accent-soft` for surfaces |
| `bg-destructive` / `text-destructive-foreground` | `bg-danger` / `text-on-primary` | verify contrast on `danger` |
| `bg-popover` / `text-popover-foreground` | `bg-card` / `text-text` | |
| `border-border` / `border-input` | `border-border` | |
| `ring-ring` / `ring-offset-background` | no bridged token | remap focus style to our outline/border pattern, or add `--color-ring` to `@theme inline` |
| `rounded-sm/md/lg/xl` | Tailwind defaults today | `ThemeProvider` injects `--radius-*` but `global.css` does not register them under `@theme`; either accept defaults or register the radius vars (only `global.css` changes) |

Rules:

- Never paste Reusables' `:root` / `.dark:root` CSS-variable blocks into `global.css`. Our
  light/dark switching is `ThemeProvider`-driven, not the `.dark` class.
- If a pasted class has no bridged token, add the missing `--color-*` mapping to the task-02
  `@theme inline` block (or remap the class) — but only `global.css`, never `ThemeProvider`.
- Keep RNW's `aria-*` semantics: react-native-web 0.21 drops `accessibilityState`
  (`NAVIGATION_ACCESSIBILITY_PLAN.md` §2.1). Overlay/selection primitives must expose
  `aria-expanded`/`aria-selected`/`aria-checked` etc. directly.

### A11y re-audit every copy gets

Each copied primitive and each new view is re-audited against our bar — the 2026-07-02 portal
pass does not carry over:

1. Complete `a11y-checklist-template.md` for the view (copy protocol + checklist + evidence).
2. `node scripts/axe-check.mjs <route> cupcake` and `... modern` → both exit 0.
3. Map each checklist item to its workstream: C4 shell identity, C2/C3 roles+names, B4 selection
   state, B5 focus, C5 error surface, D1/D2 data-view alternatives, D3 pointer parity, C1
   contrast. Cite the checklist item, do not invent new rules.

## Must not contradict

- ADR §2 (Reusables scope: new web-exclusive views from `DATA_INVENTORY.md` §6 obs 1–6 only).
- `UI_FRAMEWORK_OPTIONS.md` §2 Reusables notes (copy-paste, `rn-primitives@1.4.0`, portal a11y
  pass 2026-07-02).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` (every checklist item traces to workstreams B/C/D, not
  invented rules); `AGENTS.md` rules 6–7 (no new system without need; a11y floor).

## Done means

Done means the checklist template exists and the Reusables procedure is documented, so view
task **07** (and 08–12) can start building new web-exclusive components against it.

## Execution record (2026-09-13)

- `a11y-checklist-template.md` expanded to the required minimum plus the copy protocol, per-view
  view record, exact axe commands and evidence slots; it already carried every minimum item from
  the task file (C4/B4/B5/C2/C3/D1/D2/D3).
- Reusables copy-paste procedure added above. Docs only: no dependency was added, no source or
  style file changed, `shared/ui` and existing screens untouched. "Setup alone changes no
  behaviour."
- Why docs-only: Reusables is copy-paste (ADR 0004 §2), so there is nothing to install repo-wide;
  the peer packages are installed by the first view that actually copies a primitive, per the
  procedure. Adding them now would introduce dependencies with no consumer (`AGENTS.md` rule 6).
- Acceptance #1 (second agent can build a view from task 06 + template) and #2 (template exists,
  07–12 reference it) are satisfied by this file + `a11y-checklist-template.md`.
- Gate: `npx tsc --noEmit` 0 errors; `npm run lint` 0 errors (2 pre-existing warnings);
  `npm test` matches `critical-bugfixes-status.md` verbatim; axe zero violations on all 7 guarded
  routes in both themes — unchanged from baseline because only docs changed.
