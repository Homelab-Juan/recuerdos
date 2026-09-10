---
status: draft
last_reviewed: 2026-09-11
owner: juan
related: [cross-cutting/theming.md, cross-cutting/ui-components.md, cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md, DECISION_OPTIONS.md]
---

# UI / design-system framework options — UI-unification Phase 0

Research input for Juan's decision. **No recommendation is made here.** All
maintenance figures were pulled from the GitHub API on **2026-09-11**; download
and package-size figures from the npm registry on the same date. Framework
landscapes move — re-check before acting.

## 0. How to read this

Two very different adoption modes hide behind "adopt a framework", and they
change the accessibility and migration answers completely:

- **Mode 1 — styling/theming engine only.** Keep the in-house components
  (`shared/ui/components`, the sheet system, `SwipeableTabs`, etc.) and swap only
  the style/theme plumbing (`ThemeColors`/`tokens`/`isModern` branches) for the
  framework's engine. NativeWind, Unistyles, Restyle and `@tamagui/core` fit
  here.
- **Mode 2 — full component kit.** Replace the in-house components with the
  framework's. React Native Paper, the `tamagui` UI kit, gluestack-ui and
  HeroUI Native fit here.

Because the WCAG 2.1 AA bar was earned on the **in-house components** (Batch
1–3: `aria-selected`/`role`/`aria-controls`/roving tabindex/inert panes, named
icon controls, corrected contrast tokens), Mode 1 **preserves** that work and
Mode 2 **re-opens** it component by component. That is the single most important
distinction for the a11y requirement.

The current stack is already **Expo 57 / React Native 0.86 / React 19.2 / New
Architecture**, and already depends on **NativeWind `5.0.0-preview.2` +
`react-native-css 3.0.4`** (with `@expo/ui` for the date/time pickers). Scale:
~60 files in `shared/ui` (~25 primitives + ~24 sheet files + victorian set),
**141** domain `.tsx` files, **23** domain screens, **136** files calling
`useTheme()`, and only **29** files using `className` (so the app is
StyleSheet/inline-first today).

## 1. Comparison table

| | Tamagui (v2) | NativeWind v5 + React Native Reusables | gluestack-ui v5 | React Native Paper | react-native-unistyles v3 | HeroUI Native |
| --- | --- | --- | --- | --- | --- | --- |
| **Mode** | 1 (`core`) or 2 (kit) | 1 engine + optional 2 (copy-paste) | 2 (copy-paste) | 2 | 1 | 2 |
| **Stars / forks** | 14.2k / 615 | 8.1k / 405 (NativeWind) | 5.3k / 234 | 14.5k / 2 244 | 2.9k / 128 | 3.6k / 140 |
| **Maintainer** | natew + community (253 contrib.) | community (74 contrib.); Reusables 50 | community (92 contrib.) | **Callstack** (company, 366 contrib.) | 1 primary dev + 1 web dev (60 contrib.) | HeroUI org (30 contrib.) |
| **Open issues / PRs** | 70 / 25 | 43 / 24 | 10 / 7 | **331 / 158** | 25 / 22 | 9 / 3 |
| **Last commit (2026-09-11)** | 09-07 | 07-08 | 09-02 | 09-09 | 08-13 | 08-31 |
| **Latest release** | v2.7.7 (08-15) | v4.2.6 stable; **v5 preview**.4 (05-15) | v5.0.0 (06-25) | v5.15.3 (05-26); **v6.0-alpha** (06-15) | v3.3.0 (07-10) | v1.0.9 (08-31, launched 2025-06) |
| **Breaking rewrites** | v1→v2 (2026) | v3→v4; v4→v5 in preview | v3→v4→v5 (Tailwind v4) | v3→v4→v5→v6-alpha | **v2→v3 full rewrite (C++/Nitro)** | none yet (pre-1.0 → 1.0) |
| **A11y out of the box** | Partial — headless primitives + `aria-*`; open concern that kit components need a11y customisation | **None** (styling only) → your components/all a11y untouched | Good — built on `gluestack/react-native-aria` (WAI-ARIA, VoiceOver/TalkBack) | Partial — MD3 roles, migrating to `aria-*`; kit is opinionated | **None** (styling only) → a11y untouched | Good — per-component a11y, `accessibilityRole`/`aria`, VoiceOver modal containment |
| **Preserves the WCAG AA bar?** | Only in Mode 1 | **Yes** (Mode 1) | No — re-audit each pasted component | No — re-audit + visual redesign | **Yes** (Mode 1) | No — re-audit each component |
| **Theming/token fit** | Rich variants + Radix colors; replaces `ThemeColors` plumbing | **Already bridged** to `useTheme` CSS vars; v5 CSS-first `global.css` | shadcn-style semantic tokens in `global.css`; replaces plumbing | MD3 theme; fights the victorian/modern design | Excellent — themes/variants/breakpoints/media, CSS vars on web | Tailwind v4 tokens via Uniwind; replaces plumbing |
| **Web + native parity (large screens)** | **Strong** — compiler → atomic CSS + media queries; `react-native-web-lite` | **Strong** — Tailwind responsive utilities on RN + web | Fair — Expo web works; v5 **dropped Next.js** and de-prioritises web-only | Mobile-first MD; RNW works but no first-class large-screen story | **Strong** — custom web parser, media queries, SSR | Native-first; separate HeroUI **web** lib for web views |
| **Migration cost (this repo)** | Large (kit) / medium-large (core) | **Small** (engine already present) → medium if using Reusables | Large | Large / near-rewrite (visual language) | Large (rewrite every `StyleSheet`, no component swap) | Large |
| **Bundle (unpacked npm)** | `tamagui` 2.77 MB; `@tamagui/core` 1.14 MB | nativewind 419 KB + `react-native-css` | `@gluestack-ui/core` 1.43 MB (modular paste) | **3.77 MB** / 1 200 files | 1.45 MB | **5.27 MB** (incl. docs/examples) |
| **Weekly npm downloads** | ~126k (`core` ~150k) | **~1.03M** | `core` ~83k (`themed` ~19k) | ~249k | ~147k | ~87k |
| **Fabric / New Arch** | Yes (RN 0.81+, React 19+, TS5+) | Yes (v4/v5) | Yes (via NativeWind v5) | v5 yes; v6-alpha | Yes — **mandatory** (Nitro/JSI) | Yes (react-native-aria/Uniwind) |
| **Notable risk** | Churn history; a11y of kit components; compiler/build complexity | v5 still **preview**; pinned `lightningcss`; supply chain | v5 brand-new major; web de-prioritised | Huge backlog; MD3 redesign; v6 breaking | **Bus factor**; web `StyleSheet` opaque-props bug breaks `expo-image` (issue #1165) | Young (2025); large unpacked; Uniwind maturity |

## 2. Candidate notes

### Tamagui (v2) — `tamagui/tamagui`

- **Health:** very active (last commit 2026-09-07; 1 382 releases). v2.0.0 shipped
  2026-05-23 as a stabilisation major; the migration from v1 is "moderate"
  ([release notes](https://tamagui.dev/blog/version-two)). Historically
  high-churn (started as a side project; v2's stated goal is stability). 70 open
  issues / 25 open PRs.
- **A11y:** v2 **removed the RN `accessibility*` props in favour of web-standard
  `aria-*`/`role`**, matching the direction this repo already took; headless
  packages (`@tamagui/tabs-headless`, `switch`, `checkbox`, `radio`) cover state,
  keyboard and a11y. However there is an **open, unanswered discussion**
  (#3466, May 2025) from a team that found the web components need substantial
  customisation to be accessible — so kit-level a11y should be treated as
  unproven for the AA bar and re-audited per component.
- **Theming:** variants + theme system + Radix Colors v3; would replace the
  `isModern` fan-out and `ThemeColors`/`tokens` plumbing. The Batch U-B/C1
  contrast fixes would need remapping into the new theme objects.
- **Web/native:** its core pitch is 100% parity; the compiler emits atomic CSS
  on web and hoisted styles on native, with responsive media queries — the
  strongest large-screen story of the set.
- **Fabric:** targets RN 0.81+, React 19, New Architecture. Compatible with the
  current Expo 57 / RN 0.86 stack.
- **Cost:** Mode 2 ≈ large (documented in `ui-components.md` Option A as
  "weeks"); Mode 1 (`@tamagui/core` + `styled`) medium-large.

### NativeWind v5 + React Native Reusables

- **Health:** NativeWind 43 open issues / 74 contributors, last commit
  2026-07-08. **v4.2.6 is the stable line; v5 is still preview**
  (`5.0.0-preview.4`, 2026-05-15) — and this repo is already on that preview
  with `react-native-css 3.0.4`. Reusables is copy-paste, not a dependency:
  8.4k stars, 50 contributors, `rn-primitives@1.4.0` (2026-03-28), with an
  accessibility pass on portal components merged 2026-07-02.
- **A11y:** NativeWind is **styling only** — adopting it changes no component and
  therefore **preserves every Batch 1–3 fix**. Reusables/other component sets
  are optional and would be re-audited where used.
- **Theming:** the smallest delta — the app already injects theme tokens as
  NativeWind CSS vars (`ThemeProvider`), so Mode 1 is a continuation, not a
  rewrite. Tailwind v4's CSS-first `global.css @theme` can carry the tokens.
- **Web/native:** responsive utilities plus `react-native-css`; good large-screen
  support. Only 29 files use `className` today, so the 136 `useTheme` consumers
  would migrate gradually.
- **Fabric:** v4/v5 support it. Watch the v5 preview + pinned
  `lightningcss@1.30.1` supply chain for a 20-year horizon.
- **Cost:** Mode 1 **small** (already installed); Reusables adoption medium.

### gluestack-ui (v5)

- **Health:** active (last commit 2026-09-02), low backlog (10/7), 92
  contributors. **v5.0.0 stable only 2026-06-25**, a fresh major that moved to
  NativeWind v5 / Tailwind v4, **dropped Next.js**, removed universal templates,
  and now serves copy-paste components from a separate branch.
- **A11y:** the strongest "built-in" story of the component kits — components are
  built on `gluestack/react-native-aria` (WAI-ARIA design patterns,
  VoiceOver/TalkBack). Still, pasted components land in the repo and each screen
  would need axe re-verification to hold the AA bar.
- **Theming:** shadcn-inspired semantic tokens in `global.css` via `@theme
  inline`; replaces `ThemeColors`/`isModern`.
- **Web/native:** Expo web supported, but v5 explicitly de-prioritised web-only
  frameworks — for Juan's web-exclusive richer views, the maintainer direction is
  not web-first.
- **Cost:** large (component kit + Tailwind v4 token migration).

### React Native Paper (v5 / v6-alpha)

- **Health:** very active and **company-backed** (Callstack), last commit
  2026-09-09, 366 contributors — but the **largest backlog by far**
  (331 open issues / 158 open PRs), and a **v6 alpha** already proposes breaking
  changes (MD3 `TextInput` rewrite). Major lines v3→v4→v5→v6.
- **A11y:** MD3 roles with an internal migration to `aria-*` (PR #5005, merged
  2026-06-23). It is a full kit with an **opinionated Material look**, so Mode 2
  means re-auditing and re-designing.
- **Theming:** Material 3 theme (MD3 color scheme) — the least compatible with
  the in-house victorian/modern visual language; tokens could be mapped but the
  design would fight the system.
- **Web/native:** mobile-first; RNW works but there is no first-class
  large-screen/responsive story.
- **Cost:** large / near-rewrite (visual language change).

### react-native-unistyles (v3)

- **Health:** v3.3.0 (2026-07-10), last commit 2026-08-13, 25/22 backlog, 60
  contributors. **v3 is a complete rewrite** (C++ core + Nitro/JSI; New
  Architecture mandatory, React 19, not compatible with Expo Go). The maintainer
  publicly notes a concentration risk: one primary dev for native, one for web,
  funded mainly for hosting — a real consideration against a 20-year horizon.
- **A11y:** **styling only**, so it preserves the in-house components and all
  a11y work. But v3's web `StyleSheet.create()` returns opaque non-enumerable
  style objects that **break third-party components on web, notably
  `expo-image`** (issue #1165, April 2026) — and this app uses `expo-image`.
- **Theming:** arguably the best conceptual fit (themes, variants, breakpoints,
  media queries, CSS-variable theming with no re-renders); the token *values*
  carry over, the plumbing is rewritten.
- **Web/native:** strong responsive/SSR support.
- **Cost:** large — every `StyleSheet` import must change plus a Babel plugin;
  no component replacement, so no UI redesign.

### HeroUI Native

- **Health:** youngest (launched 2025-06, v1.0.9 2026-08-31) but very actively
  released and backed by the HeroUI org (its web sibling, `heroui-inc/heroui`,
  has 30.6k stars). 9 open issues / 3 PRs, 30 contributors. Built on **Uniwind**
  (Tailwind v4 for native), not Unistyles.
- **A11y:** claims per-component accessibility (focus management, touch targets,
  screen-reader support); releases show `accessibilityRole`, `aria-*` and
  VoiceOver modal containment work. Promising but new; Mode 2 still needs
  per-component re-audit.
- **Theming / web:** Tailwind v4 design tokens + a Figma kit. It is
  **native-first**; web-exclusive views would use the separate HeroUI web library
  rather than the shared native components, so web/native parity is split.
- **Cost:** large (component kit). Bundle is the largest observed (5.27 MB
  unpacked, including docs/examples).

## 3. Ruled out during research

- **Shopify Restyle — being archived.** Shopify's engineering post of
  **2026-09-10** ("Native is now the future of mobile at Shopify") states:
  "Restyle has a smaller user base … so we're archiving this repo. We'll keep it
  working through the end of 2026, then stop maintaining it." Last release
  v2.4.5 (2025-03-19), last commit 2025-08-28. Its token model would have been a
  good theming fit, but it cannot meet the 20-year maintenance horizon. (It is
  also Mode 1 only — no components or a11y.)
- **UI Kitten / Dripsy / Magnus UI** — no current releases; excluded as
  inactive.

## 4. Decision axes (no recommendation)

Facts Juan needs to weigh against the stated requirements:

1. **A11y bar (hard requirement):** only **Mode 1** (keep components, swap the
   engine) leaves the zero-axe-violation work intact. Every Mode 2 kit requires
   re-auditing adopted components; Tamagui kit a11y is the least proven, gluestack
   and HeroUI start from `react-native-aria`/mobile best practices.
2. **20-year maintenance horizon:** Callstack (Paper) and Tamagui have the
   largest contributor bases; Unistyles has a documented bus-factor; Restyle is
   already gone; NativeWind v5 and gluestack v5 are on a preview/fresh-major
   footing.
3. **Web-exclusive richer views:** Tamagui, Unistyles and NativeWind have the
   strongest responsive/web story; gluestack v5 has de-prioritised web-only;
   Paper is mobile-first; HeroUI Native relies on a separate web library.
4. **Theming/T-C investment:** NativeWind is the only option that extends the
   existing token bridge rather than replacing it; the Batch U-B/C1 contrast
   work would be remapped (not lost) under the others.
5. **Migration surface:** `ui-components.md` already sizes Mode 2 as large
   (finance ~40+ bypass files, four dialog systems, theme branches still needing
   a product decision). Mode 1 is a styling pass; it does not fix the
   badge/dialog/card/input duplication or the `isModern` fan-out by itself.
6. **Fabric/RN 0.86:** all six support the New Architecture; Unistyles *requires*
   it (and Nitro), which is already the default here.

Sources: GitHub REST API and npm registry (queried 2026-09-11),
`tamagui.dev/blog/version-two`, `gluestack.io` v5 release notes,
`shopify.engineering/back-to-native`, Unistyles issue #1165 and discussion #774,
HeroUI Native docs, and the repo's own `theming.md` / `ui-components.md` /
`NAVIGATION_ACCESSIBILITY_PLAN.md`.
