# Owner iPhone checklist — real-device validation (A8)

Run by Juan on a physical iPhone. The agent cannot run this; it does
not block redesign progress, but task 20 and final sign-off record
it as **pending** until the results below are filled in. Prior
real-device baseline: M5 (`docs/poc/ios-validation-report.md`).

Record first: device model ____ · iOS version ____ · date ____ ·
build/commit ____ · installed as standalone PWA (Add to Home Screen)
from https://recuerdos.juancasa.party ☐

## 1. Bottom sheet: focus + on-screen keyboard (task 09 primitive, first used in task 12)

1. Open **Add transaction** from the round `+` button (bottom-right)
   on Finance → Summary.
   - Sheet rises from the bottom, background dimmed. ☐
   - Expected: the Amount field is focused (cursor visible) without
     an extra tap. ☐
2. Type an amount (e.g. `12,34`) with the on-screen keyboard up.
   - Expected: the focused field stays visible above the keyboard
     (not hidden behind it); you can scroll the sheet so the field
     and the Save button are reachable while typing. ☐
3. With the keyboard still up, tap **Save transaction** (footer).
   - Expected: Save is reachable above the keyboard / after a short
     scroll; the sheet closes on success and focus returns to the
     `+` button. ☐
4. Reopen the sheet, type into Amount, then tap the **X** (top-right)
   and also try tapping the dimmed background.
   - Expected: both close the sheet without saving; background tap
     does not leave the sheet stuck. ☐
5. Dismiss the keyboard (keyboard's own hide key) while the sheet is open.
   - Expected: sheet stays open, typed value kept. ☐
Notes: ______________________________________________ ☐ Pass ☐ Fail

## 2. Safe-area insets (standalone PWA)

1. Launch from the Home Screen icon (standalone, no Safari chrome).
2. Bottom tab bar: **Summary / Transactions / Accounts / Finance
   settings** labels fully visible above the home indicator; no
   overlap/clipping. ☐
2. Round `+` button: fully visible, not under the home indicator,
   does not cover the tab bar labels. ☐
3. Kebab menu (top-right ⋮): open it; **Log out** row (bottom) fully
   visible above the home indicator/bar area. ☐
4. Bottom sheet footer (Cancel/Save): visible above the home
   indicator when the keyboard is down. ☐
Notes: ______________________________________________ ☐ Pass ☐ Fail

## 3. Scroll lock

1. Open the kebab panel; drag/scroll on the dimmed background.
   - Expected: the page behind does **not** scroll. ☐
2. Close it; open the Add sheet; drag on the dimmed background.
   - Expected: page behind does not scroll. ☐
3. Inside the sheet, scroll the form fields (Amount → Store).
   - Expected: sheet content scrolls; the footer (Cancel/Save)
     stays pinned at the sheet bottom. ☐
4. On a long page (Finance), scroll to the very bottom.
   - Expected: the last content is reachable above the tab bar
     (not hidden behind it). ☐
Notes: ______________________________________________ ☐ Pass ☐ Fail

## 4. Back-gesture behavior

1. With the Add sheet open, edge-swipe from the left edge.
   - Expected: record what happens (sheet closes? navigation back?
     nothing?). Acceptable: sheet closes OR nothing happens —
     **not** acceptable: app exits/loses the typed amount silently
     with no way back. ☐
2. Close the sheet the normal way, then edge-swipe back on the page.
   - Expected: navigates to the previous page (stack behaves). ☐
3. Quit and relaunch the PWA from a deep link
   (e.g. open `https://recuerdos.juancasa.party/finance/transactions`
   in Safari → Add to Home Screen flow / or relaunch app).
   - Expected: app opens on Transactions, logged in (or login
     screen), no blank page. ☐
Notes: ______________________________________________ ☐ Pass ☐ Fail

## 5. Shell tasks 05–08 spot checks (iPhone, portrait)

1. Topbar: **Recuerdos**, domain with dot (● Finance), kebab ⋮ — all
   readable, kebab tappable (≥44px). ☐
2. Kebab panel: **Finance** row shows a ✓ (active), **Health** does
   not; tap Health → lands on Health Summary, panel closes,
   topbar domain now **Health** with salmon dot. ☐
3. Scroll the Finance page: topbar stays pinned at top; tab bar
   stays pinned at bottom. ☐
4. Theme: Settings → Appearance → Dark: whole UI dark incl. sheet
   and tab bar; back to Auto follows system. ☐
Notes: ______________________________________________ ☐ Pass ☐ Fail

## Result

- Overall: ☐ Pass ☐ Fail — failures listed with steps:
  ______________________________________________________
- Date/device recorded above; results copied back to the agent.
