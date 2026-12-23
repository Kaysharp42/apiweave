# OpenMouse reskin — core-feature impact analysis

Status: analysis complete (2026-11-30). Research-only; nothing implemented. This file is the
companion to `00-index-and-plan.md` (plan) and answers the owner's question: *"if something will
break the current canvas etc., tell me."*

Method: every claim below was verified against the working tree at `origin/main 0e062390`
(this worktree). `file:line` references are to the current code, not to the OpenMouse clone.
Risk column: **NONE** = pure restyle, core features untouched. **LOW** = works, but touches a
file where a careless edit breaks something. **BREAKS** = will break or change a core feature's
behaviour *unless the stated mitigation is applied*. "Core features" = the canvas
(create/edit/connect/drag/select/group/zoom/run/poll), autosave + Save/Ctrl+S, the run camera
and choreography, the agent dock terminal, navigation, and theming.

The single most important structural fact for this whole reskin: **APIWeave's colours are
CSS-variable-driven end to end.** `base.css` defines `--aw-*` values, `index.css`'s `@theme
inline` maps them to Tailwind utilities, and **~695 `--aw-*` references live inside TSX**
(per `04-apiweave-current-ui.md` §2.3, spot-verified by grep) — including the entire canvas:
edge strokes (`CustomEdge.tsx:66-112`), node status borders/glows (`BaseNode.tsx:54-140`),
background dots (`WorkflowCanvas.tsx:2130`), minimap paint (`WorkflowCanvas.tsx:1853-1880`),
the xterm palette (`AgentTerminal.tsx:363-371`). A reskin that **changes the values but keeps
every `--aw-*` name** propagates to the whole app, canvas included, with zero TSX edits. A
reskin that **renames tokens** (to `--ink-0`/`--text-1` etc.) silently breaks all of it: a
missing CSS var makes `stroke: var(--aw-status-running)` resolve to nothing and the edge
disappears. **Recommendation: never rename. Keep `--aw-*` as the canonical names and express
the OpenMouse palette through them** (the OpenMouse *values* are the deliverable; its *names*
are not). Everything below assumes that rule.

---

## 1. Adoption table — every OpenMouse element we intend to adopt

| # | OpenMouse element | What changes in APIWeave | Files affected | Risk | Why | Mitigation that keeps the feature identical |
|---|---|---|---|---|---|---|
| 1 | **Sidebar 248/68 rail, no top bar** | Merge `AppNavBar` (44/146px rail, 3 sections) + `Sidebar` (236px list) into one OpenMouse-style 248px sidebar collapsing to a 68px icon rail; dissolve `MainHeader`; move brand + theme toggle + git controls into sidebar/footer; nav gets `aria-current` rows | `layout/MainLayout.tsx` (shell), `layout/AppNavBar.tsx`, `layout/Sidebar.tsx` + `sidebar/*`, `layout/MainHeader.tsx` (→ dissolved), `layout/TitleBar.tsx`, `constants/AppNavBar.ts`, `electron/main.ts` + `electron/window_chrome.ts` (drag/overlay), `index.css:304-327` (`.desktop-shell` height hacks), e2e (`desktop-smoke`, `sidebar-row-actions`) | **BREAKS** | Three separate breakages: (a) `MainHeader` **is the window's drag region** for the frameless window (`MainHeader.tsx:84-94` `dragStyle`/`noDragStyle`/`WINDOW_CONTROLS_INSET`; `window_chrome.ts:27` `TITLE_BAR_HEIGHT=48`; `index.css:304-319` reserves `h-header` from `h-screen`), and the native min/max/close overlay is drawn by the OS over its right corner (`main.ts:356-365`); (b) `DesktopSplit`'s Allotment is `key`ed on rail/list state and its pane structure is guarded (`MainLayout.tsx:331-335`, `DesktopSplit.test.tsx`); (c) `minWidth: 800` (`main.ts:353`) cannot hold 248 sidebar + 280 agent + 280 right panel + canvas | (a) The window must still own a drag strip and a 48px-tall strip for the Win/Linux overlay: make the new sidebar's 48px brand/head row the drag region (same `dragStyle` machinery), keep `titleBarOverlay.height` in sync with whatever row the controls sit on, keep `[data-platform="darwin"] .aw-window-chrome` traffic-light clearance (`index.css:325-327`), keep `WindowChromeStore`'s `chrome-merged` logic (`WindowChrome.test.tsx:59,83-91`). (b) Either keep Allotment for the outer split (preferred) or replace with a CSS grid but **preserve the invariants**: exactly one shell branch chosen in JS (`MainLayout.tsx:113` `useMediaQuery`, comment 229-282), agent pane always-mounted + collapsed via `visible` + `preferredSize 0` (`MainLayout.tsx:371-380`), canvas pane `LayoutPriority.High` (`:386`), re-`key` on any width-mode change. (c) Re-derive `minWidth` for the new geometry (≈248 + agent 280 + canvas ≈ 1000) *or* auto-collapse the sidebar to the 68px rail below a threshold — and re-run the 768px regression intent of `node-modal.spec.ts:260-265`. Keep all e2e aria names (`Main navigation`, `Sidebar`, `Toggle sidebar` — `sidebar-row-actions.spec.ts:208`). |
| 2 | **Centred 1160px content column** (`--content-w`, `--page-x 32`, `--page-top 28`) | Settings/environments/secrets/version-history/tutorial/project pages get a centred max-width column with page head (22px title + meta); **canvas stays full-bleed** | `pages/*Settings*`, `pages/WorkspaceEnvironmentsPage.tsx`, `pages/WorkspaceSecretsPage.tsx`, `pages/WorkspaceVersionHistoryPage.tsx`, `pages/TutorialPage.tsx`, `pages/WorkspaceProjectPage.tsx`, `App.tsx` `WorkspacePageRoute` wrapper | **LOW** | Pure additive layout wrapper; the canvas never sees it | Wrap only page-route children (inside `App.tsx:235-264` `WorkspacePageRoute`, which already isolates pages in an `absolute inset-0` opaque surface and calls `CanvasSurfaceContext.setCovered`). Never apply to `Workspace`/`WorkspaceCanvasPane`. Keep the cover mechanism byte-for-byte (see hazard §2.2). |
| 3 | **ASCII glow field background** (40 rows, ramp ` .:-=+*#%@`, accent glow top-right, one-time 520ms sweep, clean-room from `03 §5`) | A decorative `aria-hidden` field behind the shell on list/settings pages; rebuilds on column-count change; sweep on load + theme change | New `components/AsciiField.tsx` + `utils/ascii.ts`, `styles/shell` additions in `index.css` or a new `styles/shell.css`, `MainLayout.tsx` (mount point), `node-motion`-style reduced-motion rules | **LOW** | It is static pre-formatted text on one absolutely-positioned layer (`pointer-events:none`) — it does not repaint during ReactFlow pans (the canvas is a sibling, opaque) and OpenMouse caps it with `content-visibility:auto`. The sweep is one-shot, not a loop | Mount once at shell root; `pointer-events:none; user-select:none; aria-hidden`; keep the canvas surface opaque (`bg-surface` on `.react-flow`, already the case — `index.css:334-343`) so it never shows through the canvas; gate the sweep behind both reduced-motion systems (the global clamp `index.css:693-702` exists; also add the explicit `animation:none` opt-out pattern OpenMouse uses). Per-session seed + column-count memo so resizing the window doesn't rebuild rows. |
| 4 | **Floating bottom-centre bar** (OpenMouse's pending-changes pill: `--solid-2`, `--lit`+`--shadow-float`, `om-rise` 260ms, `min(680px, 100%-48px)`) | Reuse the *visual* for a run-status / unsaved-flush indicator ("Saving…", "Run in progress — N nodes"), **not** for staging; autosave stays the only save path | New organism + `MainLayout.tsx` mount, `index.css` panel positioning | **LOW** (but see hazard §2.7) | New component; the only collision is spatial | The canvas **already occupies bottom-centre during a run**: `RunFollowPill` mounts in a `FlowPanel position="bottom-center"` (`WorkflowCanvas.tsx:2158-2162`), and the bottom-left/right corners hold the Controls column and the minimap+action stack (`CanvasChrome.ts:11-56`). Mount the bar at shell level (above the footer, or over it), not inside the canvas pane, so it can never overlap `RunFollowPill`; keep it out of the canvas's pointer events entirely. Do **not** wire any Apply/Revert semantics to it (owner decision; hazard §2.7). |
| 5 | **Bottom-right toasts** | Already bottom-right (sonner) — restyle to OpenMouse's toast anatomy (icon + title/detail + dismiss, `--shadow-float`, radius 10, 380px width, kind colours from `--aw-status-*`) | `atoms/Toast.tsx` (wrapper config), `index.css:713-730` (no-drag rules), optional sound hook (see #19) | **NONE** | Position and plumbing already match; only the skin changes | Keep `offset={{ bottom: 40, right: ACTION_STACK_CLEARANCE }}` logic (`Toast.tsx:16,31`) — it exists to clear the canvas action stack and the 32px footer; keep the `-webkit-app-region: no-drag` rules (`index.css:713-730`) which exist because the *top* is the drag region (moot at bottom-right, keep them anyway for the footer); keep `theme={darkMode ? "dark" : "light"}` so toasts follow the app, not the OS (`Toast.tsx:34`). If width changes from 300px, re-check the 800px-window clearance comment at `Toast.tsx:35-38`. |
| 6 | **Help launcher** (44px circle, fixed bottom-right above toasts, 380px accordion panel, Escape + outside-click close, focus returns to launcher) | New floating help/FAQ launcher at shell level (bottom-right, above the footer line, clear of toasts) | New organism, `MainLayout.tsx`, `constants/keyboardShortcuts.ts` + `hooks/useKeyboardShortcuts.ts` (if a hotkey is added) | **LOW** | Additive; two collisions to mind: the canvas's bottom-right action stack + minimap, and the shortcut registry rule | Mount at **shell** level (fixed, right of the footer or floating above it), never inside `WorkspaceCanvasPane`, so it cannot cover the minimap/`AddNodesPanel` stack; z-order below sonner (sonner z is managed by its own portal). Any hotkey must go through the one-registry rule (`AGENTS.md` §5.6; `useKeyboardShortcuts.ts:74-82` is the single document `keydown` listener) — no raw `addEventListener` (the only sanctioned exception is `CompactShell`'s Esc, `MainLayout.tsx:236-244`). Escape-closes must not swallow ReactFlow's Escape (harmless today, but implement as "close if open, else pass through"). |
| 7 | **Inset-shadow edges instead of borders** (`--lit`, `--inset-shadow`, wells; "edges are box-shadows, borders only for true dividers") | Panels/cards/inputs/menus swap hairline borders for the `--lit` inset edge; inputs/segmented become recessed wells; floating layers get `--lit` + `--shadow-float` | `styles/base.css` (new shadow tokens), `molecules/Panel.tsx`, `molecules/Card.tsx`, `molecules/Modal.tsx`, `atoms/{Input,Select,TextArea,Badge,Tooltip}` + long tail (401 `rounded*`, ~1,928 raw elements in 252 files) | **LOW** (mechanically large, semantically safe) | The app's borders are almost all decorative hairlines driven by the global `@layer base` border-color rule (`index.css:289-297`) — restyling them is a component-layer sweep | Three border families are **semantic and must survive**: (1) node status borders encode run state (`BaseNode.tsx:71,87,105,121` — `border-[color-mix(...)]`), keep them; (2) group frames are dashed *identity* (`index.css:757-767` `.aw-group` 1.5px dashed + selected ring), keep; (3) focus rings are `outline`, not border (`base.css:387-391`, handle focus `index.css:595-599`) — keep outlines; do not port OpenMouse's box-shadow focus ring onto node-layer elements whose box-shadow slots are already semantic (hazard §2.12). Keep the `@layer base` border-color rule so any unswept `border` utility still follows tokens. |
| 8 | **Radii 3/6/10/14** (`--r-xs/sm/md/lg`; chips/controls/panels/dialogs) | Bind Tailwind's `--radius-*` namespace to 3/6/10/14 so all 401 stock `rounded-*` usages retarget at once; node radii stay a separate family | `index.css` (`@theme`: add `--radius-xs…lg`), `base.css` (`--aw-radius-*` raw-CSS mirrors) | **LOW** | Stock Tailwind radii (2/4/6/8px) are not bound to `--aw-radius-*` today (`04 §2.5`), so binding the namespace is one edit | **Do not touch the node radius family** (`--aw-radius-node*`, `rounded-node*` — `base.css:153-157`, `index.css:244-248`); the rule "never used outside `components/nodes/` + `atoms/flow/`" is what keeps the canvas visually stable while chrome changes around it. `--aw-radius-md` etc. are read by raw CSS (ReactFlow Controls/minimap `index.css:412,439,443`) — update those values in the same commit. Nothing asserts chrome radii (`design-tokens.test.ts` asserts no hex; `node-chrome.test.tsx` asserts the tile-hue mechanism, not radius). |
| 9 | **DM Sans + tabular numerals** (self-hosted variable TTF, `opsz 14`; tabular nums everywhere a number can appear) | Replace Inter with bundled DM Sans; add `font-variant-numeric: tabular-nums` where figures matter (footer status, minimap/canvas metrics, run durations, env/secret counts) | `main.tsx:9-17` (font imports), new `public/fonts/DMSans-Variable.ttf` + OFL, `index.css:229-233` (`--font-sans`/`--font-display`), `base.css:287-295` (body font-family), long-tail `tabular-nums` utility class | **LOW** | Fonts are already self-hosted through Vite (`main.tsx:6-17`); the CSP serves only `app://local`, so OpenMouse's Google-Fonts habit must not be copied anyway | Keep JetBrains Mono (`--font-mono`) — APIWeave uses it for code/JSON/URLs, same as OpenMouse. DM Sans ships no italic — audit for `<em>`/italic usage and either accept faux or restyle (OpenMouse sets `font-synthesis: none`; APIWeave doesn't use italics meaningfully — verify during phase 1 QA). Add a shared `tabular-nums` utility rather than per-component styles; do not change node-layer font sizes (see #10). |
| 10 | **13px body / px type scale** (22/15/13/12/11; buttons 12.5px; figures 30px/600; never uppercase, never positive tracking) | Remap the chrome type scale at token level (`--text-sm: 13px` etc. in `@theme`), sentence-case pass on labels, drop `tracking-wide`/uppercase micro-labels | `index.css:241-242` (`@theme` `--text-*`), long-tail `text-sm`→auto, `uppercase`/`tracking-*` sweep | **LOW–BREAKS** (breaks only if applied to the node layer) | Remapping `--text-sm` retargets every `text-sm` in one edit; the 11px floor (`--text-2xs`) already matches OpenMouse's small size, so `DESIGN.md`'s floor rule survives | **Leave the node layer's type sizes alone in this pass.** Node slab width constants (`--width-node-compact: 200px`, `--max-width-node: 320px`, `index.css:157-163`) were tuned for the current 11/12px node typography; changing node text metrics without re-measuring risks clipped titles/URL truncation at 200px. Do the chrome remap first, run the canvas e2e visual spec, then decide on a separate node-typography pass. `CanvasToolbarBand = 56` (`CanvasChrome.ts:43`) assumes 32px toolbar controls — OpenMouse's controls are also 32px, so the band constant stays true. Keep the ESLint `text-[Npx]` ban. |
| 11 | **Green accent `#5dde89`** (accent = active place / primary action / focus / fills; `--accent-rgb` triple for alpha) | Replace the ink-teal `--aw-primary` family with emerald in dark themes; **per-theme accent in light** (OpenMouse's own `light` uses `#c4581f`, not green — see hazard §2.8 for the contrast math) | `base.css:66-73,221-230` (`--aw-primary*`, `--aw-on-primary`, `--aw-border-focus`), `index.css:80,84` (daisy mirrors), `index.css:178-181` (`@theme` static primary hexes), `window_chrome.ts` (if focus colour is mirrored anywhere) | **BREAKS** | In APIWeave the accent is **selection + focus + the live connection line**, and green is **pass**. OpenMouse's own emerald sets `--ok == --accent` (`01 §2.4.4`), which is harmless when green only means "connected". Here it collides: a selected node ring (`--aw-glow-select`, `base.css:180-181`) would be pixel-identical to the success glow (`--aw-glow-success`); the connection line being dragged (`connectionLineStyle` stroke `var(--aw-primary)`, `WorkflowCanvas.tsx:221-225`) would look like a passed edge (`CustomEdge.tsx:75-82`); the assertion pass socket is literally pinned green (`AssertionNode.tsx:305-313`) | Adopt `#5dde89` as the *brand/active* accent, but (1) keep `--aw-status-success` a **different green** (e.g. the existing `#4ade80`/`#15803d` families) so pass ≠ selected ≠ primary; (2) re-derive `--aw-method-get` (currently green `#4ade80`/`#15803d`, `base.css:94,238`) away from the accent, or GET chips read as primary actions; (3) consider OpenMouse's own "selected = neutral raised key, only the icon goes accent" pattern for selection so selection never competes with status hue at all; (4) add a guard: extend `status-hue.test.ts` (or a sibling) to assert `hue-gap(--aw-primary, --aw-status-success) > 25°` in the default theme — today's test only guards running (`status-hue.test.ts:67-81`). |
| 12 | **Alpha-over-opaque surfaces** (three channel triples `--tint-rgb/--shade-rgb/--accent-rgb`; translucent surfaces over opaque ground; `--lit`/`--sheen`; no backdrop blur) | APIWeave already uses exactly this architecture (`--aw-tint-rgb` + `--aw-a-*` alphas, `base.css:22-56`, and the `@theme` comment at `index.css:169-177` explains why plain colours keep opacity modifiers working) — so this is a **value swap**, not a re-architecture. OpenMouse's `--surface-1..4`/`--well`/`--glint` materials get expressed as new `--aw-*` tokens | `base.css` (values + new material tokens), `index.css` (`@theme` mappings for any new names), contrast tests | **LOW** | Same system, different numbers | Keep `--aw-surface-sunken` (the canvas backdrop) — OpenMouse has no canvas, so derive it from the ground (`--ink-1` = `--aw-surface` works, matching dark's current `surface-sunken == surface`, `base.css:214`). Keep every existing `--aw-*` name so the 695 TSX references and the ReactFlow CSS overrides (`index.css:334-486`) keep resolving. The one hard rule to port: **no `backdrop-filter`** — APIWeave currently has a single `backdrop-blur-sm` (node-modal sticky request bar, `04 §3.7`); removing it is cosmetic and frees that exception. |
| 13 | **Theme attribute switch + pre-paint init** (`data-interface-theme` on `<html>` (and any subtree), one full token set per theme, sync `theme-init.js` in `<head>`; carry dark(default)/light/OLED/mono/Catppuccin ×3) | Replace the binary `.dark`/`data-theme` flip with `data-interface-theme="<slug>"`; add a pre-paint script so the saved theme paints before React mounts; add 5 more dark palettes; theme gallery tiles that paint themselves (attribute scoping); keep a Light theme for the existing light users | `App.tsx:286-296` (theme effect), `hooks/useThemePreference.ts` (storage model), `index.html` (pre-paint script), `base.css`/`index.css` (per-theme blocks), `electron/window_chrome.ts` + `electron/main.ts:341` (native chrome colors), `atoms/Toast.tsx:34` (sonner theme), `AppContext` | **LOW–BREAKS** | Three hazards: (a) the native window overlay is repainted by **main** from a **binary dark/light palette** (`window_chrome.ts:10-24`; `App.tsx:307` `applyChrome({dark, dimmed})`) — 7 themes don't fit a boolean; (b) 1,916 `dark:` utilities in 226 files key off the `.dark` class (`index.css:43` `@custom-variant dark`) — removing the class breaks them all at once (they're *mostly* redundant with the var flip, `04 §2.3`, but "mostly" ≠ "all"); (c) the stored preference is `system\|light\|dark` (`useThemePreference.ts:9-11`) | (a) Keep `.dark` **and** add `data-interface-theme`: every carried theme except `light` sets `.dark`, so all `dark:` utilities and sonner and `applyChrome` keep working; extend `applyChrome`'s payload only if you want per-theme title-bar colours (OLED wants `#000000`, mono wants near-black) — simplest correct step: map light→light chrome, everything else→dark chrome, i.e. keep the boolean. (b) Phase the extra 5 themes as `[data-interface-theme="oled"] { … }` blocks that re-declare `--aw-*` values under the existing names — no component code changes, and a theme-gallery tile works by putting the attribute on the tile subtree exactly like OpenMouse (`01 §2.6`). (c) Migration: map stored `dark`→`emerald`, `light`→`light`, `system`→resolve then map (AGENTS' "no backward compat" applies to *code paths*, not to silently losing the user's theme choice). Pre-paint: inline a tiny script in `app/index.html` before the bundle that reads the stored slug and sets the attribute — no FOUC, and it removes today's first-paint flash where main guesses from `nativeTheme` (`main.ts:340-341`). |
| 14 | **Motion 120/180/260ms, one easing** (`--ease cubic-bezier(0.2,0.7,0.2,1)`; washes 120, moves/fades 180, layout 260; no loops except state) | Retune chrome transitions (`--aw-transition-fast/normal/slow`, `base.css:114-116`) to 120/180/260 + the OpenMouse curve; add `om-rise`/`om-fade`/`om-dialog-in`/`om-pop-in` equivalents for bars/dialogs/menus | `base.css` (chrome motion tokens), `index.css` (`@theme` `--ease-*`), new keyframes file or `node-motion.css` sibling | **LOW–BREAKS** (breaks only if applied to the node layer) | The node layer has its own guarded motion system: `--aw-dur-*`/`--aw-ease-*` (`base.css:185-199`), keyframes in `node-motion.css`, and — critically — `--aw-dur-edge-fill` is **written at runtime** by the run choreography (`runChoreography.ts:43-46`, `useRunChoreography.ts:46-52` `documentElement.style.setProperty`) so edge traversal matches playback tempo | **Do not touch the node layer's motion tokens, keyframes, or the edge-fill mechanism** (`edge-motion.test.ts:132-156` asserts `--animate-edge-fill` has no `infinite` and that `.aw-edge-fill` transitions on `var(--aw-dur-edge-fill)`; `BaseNode.test.tsx:400-424` reads the CSS text for breathe/settle/reduced-motion invariants). Note the coincidence that helps: `--aw-dur-fast` is already 180ms and `--aw-dur-normal` 260ms — the node layer is already on OpenMouse's clock. Do **not** add a reduced-motion rule stronger than the existing global clamp: `node-motion.css:139-145` documents that a hard `transition: none` on the edge fill would suppress the `transitionend` that unmounts the travelling head — the current clamp (0.01ms, `index.css:693-702`) is deliberately calibrated. |
| 15 | **Collapsible cards / masonry** (`details`-based collapsibles, `columns: 2 400px` card flow, glyph tiles, feature-switch tiles) | Settings panels and workspace pages get the OpenMouse card treatment (existing `Card`/`Panel` are already collapsible — restyle, don't rebuild); settings groups can use the masonry flow | `molecules/Card.tsx`, `molecules/Panel.tsx`, `organisms/*SettingsPanel` (8), workspace pages | **LOW** | Additive/visual; the inspector and node modal stay as they are | Masonry only on page routes. The node modal keeps its `Allotment` request/response split (`NodeModalShell.tsx:121-144`, min 360/340) and the right panel keeps its PanelTabs + `min-h-0 flex-1` slot (`WorkspaceCanvasPane.tsx:95-115`) — "one scroll region per side panel" (`AGENTS.md` rule 16) is the invariant; OpenMouse's single-scroll-container shell must not be copied (see §3). |
| 16 | **OptionMenu / Segmented / Switch primitives** (well + raised key; full keyboard parity: roving options, Escape refocuses trigger; `role="switch"`; N/A pill for unsupported) | Restyle `Select`→OptionMenu-anatomy, `Toggle`→switch track/thumb, add a `Segmented` atom for method pickers/toggles; keep existing atom APIs | `atoms/{Select,Toggle,IconSwitch}.tsx`, new `atoms/Segmented.tsx`, daisy `select`/`toggle` include list (`index.css:60-66`), `atoms/atoms.test.tsx` (class assertions) | **LOW** | Atom-level swap; daisyUI is nearly vestigial (`04 §6`: `select` ~10 uses, `toggle` via the atom, no daisy `btn`/`badge` at all) | Keep the atom names/APIs so `design-tokens.test.ts:65-102` (atom/molecule existence + export checks) passes untouched; port the keyboard contract verbatim from spec `02 §3.3-3.4` (ArrowUp/Down roving with wrap, Enter/Space, Tab-closes, Escape→refocus trigger) because the whole app's keyboard-parity story rides on it; update `atoms.test.tsx` class assertions in the same phase. If daisy `select`/`toggle`/`label` classes disappear from markup, shrink the daisyUI `include` list in the same commit (tests don't assert it). |
| 17 | **Roving-tabindex tabs** (40px well/32px keys, Left/Right/Home/End, focus follows, refocus on switch) | `TabBar` already does this (`utils/tablistKeyboard.ts`, `TabBar.tsx:20`); restyle the tab strip to the well+key anatomy; `PanelTabs` follows | `organisms/TabBar.tsx`, `molecules/PanelTabs.tsx`, `node-modal` vertical tabs | **NONE** | The interaction pattern is already implemented and tested (`TabBar.test.tsx`, `MainLayout.test.tsx`) | Keep DOM order, `role="tablist"`, ids `workspace-tab-<id>` and `WORKSPACE_TABPANEL_ID` (referenced by e2e + `Workspace.tsx`), aria-labels. Pure skin. |
| 18 | **RTL** (logical properties everywhere, ~8 explicit mirror rules) | A sweep converting physical to logical properties, if we ever ship an RTL locale | Whole long tail (mechanical) | **LOW** (defer) | APIWeave has no i18n (`04 §1` "strings inline"); nothing user-facing is RTL today | Defer to last (per `02`'s own port order); the canvas is direction-agnostic (ReactFlow), the danger zones are the same ones OpenMouse lists: switch thumb travel, popovers, the ASCII field anchor. Not required to keep any core feature working. |
| 19 | **Sounds** (WebAudio toast chimes: 659.25/523.25/392/311.13Hz, two-note arpeggio, first-gesture unlock, preference-gated) | Optional chime on run-completion toasts; synthesised, no assets; a Sounds toggle in Settings | New `platform/sound-manager` sibling in renderer, `atoms/Toast.tsx` or `hooks/useFooterStatus` wiring, Settings row | **LOW** | Additive; no files to license; the AudioContext unlock-on-first-pointer pattern avoids autoplay-policy silence | Gate behind a preference defaulting **off** in the desktop app (unverified whether OpenMouse defaults it on — flagged below); never block toast rendering on sound; respect `prefers-reduced-motion`-adjacent etiquette (a chime is not motion, but a "no sounds" preference covers it). Nothing in the test suite covers audio. |

---

## 2. WILL BREAK or CHANGE BEHAVIOUR unless handled

Concrete hazards, each with evidence. Ordered by severity.

### 2.1 Removing `MainHeader` takes the window's drag region and the native controls with it — BREAKS (window cannot be moved)

- `MainHeader.tsx:84-94`: the `<header>` carries `dragStyle` + `paddingRight: WINDOW_CONTROLS_INSET`; every interactive child opts out with `noDragStyle` (`MainHeader.tsx:36-47,101-153`).
- `electron/main.ts:356-365`: `titleBarStyle: "hidden"` + `titleBarOverlay` (Win/Linux) — the OS draws min/max/close over that bar's corner, at `TITLE_BAR_HEIGHT = 48` (`window_chrome.ts:27`).
- `index.css:304-319`: `.desktop-shell .h-screen` subtracts `h-header` (3rem) — dissolve the bar without fixing this and every `h-screen` page overflows/underflows by 48px. `index.css:325-327` reserves the macOS traffic-light clearance (`padding-left: 5rem`).
- `WindowChrome.test.tsx:59,83-91` pins `h-header` on the bar and the `chrome-merged` class dance.
- **Handling**: the new 248px sidebar's head row becomes the drag strip (same `dragStyle`/`noDragStyle` utils, `utils/windowDragStyles.ts`); `titleBarOverlay.height` and `.desktop-shell` reservations move to that row's height; GitSync/theme/accounts/tutorials relocate into the sidebar footer (OpenMouse's own footer pattern, `02 §1.3`) — none of them are canvas features, so relocation is safe as long as the aria-labels e2e relies on survive.

### 2.2 The canvas must stay mounted across navigation — BREAKS if the new shell re-routes it

- `MainLayout.tsx:126-169`: one `<main>` for the session; `<Workspace>` renders inside an `absolute inset-0` div that flips to `display: none` when a page covers it. The comment at `MainLayout.tsx:140-148` records why `display` (ReactFlow forces `visibility: visible` on nodes, so `visibility:hidden` ancestors leave nodes painted/focusable) and that unmounting loses unsaved node/edge edits and the viewport.
- `App.tsx:235-264`: `WorkspacePageRoute` = `absolute inset-0 z-10 bg-surface` opaque cover + `CanvasSurfaceContext.setCovered(true/false)` in a layout effect.
- OpenMouse has **no router at all** (`02 §1.1`) — its page model (one mounted tree, resolved-page state) is actually *compatible*, but an implementer pattern-matching "OpenMouse shell = one scroll column per page" could easily put `Workspace` behind a route condition.
- **Handling**: keep the `content` slot exactly as-is in any new shell; pages continue to be *covers*, not *routes that own the canvas*. `MainLayout.test.tsx` and `DesktopSplit.test.tsx` guard this — keep them passing semantically.

### 2.3 Allotment pane surgery / 248px sidebar vs `minWidth: 800` — BREAKS (canvas or workflow list gets crushed)

- `MainLayout.tsx:317-323`: pane width = rail (44/146) + list 236, min/max derived; `MainLayout.tsx:331-335`: the `Allotment` is re-`key`ed on collapse/list visibility **because Allotment reads `preferredSize` only on mount**; `MainLayout.tsx:359-370` documents the permanent-64px-deficit bug that crushed the workflow list at narrow widths — exactly what `node-modal.spec.ts:260-265` (768px viewport regression) caught.
- `MainLayout.tsx:371-380`: agent pane is **always mounted**, collapsed with `visible` + `preferredSize={0}` — adding/removing it remounts the canvas subtree and discards edits (guarded by `DesktopSplit.test.tsx`).
- `electron/main.ts:344-354`: `minWidth: 800` with a comment tying the floor to the 768px compact breakpoint + rail. New geometry: 248 (sidebar) + 280 (agent min) + ~380 (canvas usable) + 280 (right panel, optional) ≈ 1088 > 800.
- **Handling**: keep Allotment (or a hand-rolled split with the same three invariants: always-mounted agent pane via `visible`, re-key on width-mode change, canvas absorbs deltas); re-derive `minWidth` (~1000) **or** auto-collapse sidebar to the 68px rail below ~1000px; `CompactShell` (browser/e2e-only) keeps its own drawer model. Re-run `desktop-smoke.spec.ts:35` ("renders the desktop shell at a narrow viewport") against the new floor.

### 2.4 Agent terminal: one `MessagePort`, one holder, one key — BREAKS silently (blank terminal) if duplicated or remounted

- `useMediaQuery.ts:14-25`: the documented reason the shell branch is chosen in JS — a second, hidden copy of the dock steals the port and the visible terminal goes blank.
- `MainLayout.tsx:111-113,229-282`: exactly one of `CompactShell`/`DesktopSplit` mounted.
- `AgentDock.tsx:152-163`: `<AgentTerminal key={`${session.sessionId}:${session.startedAt}`}>` — the key must change exactly when a new process backs the same session row (resume), or the terminal keeps a dead port (comment at `AgentDock.tsx:129-141`).
- **Handling**: the OpenMouse shell port must preserve all three rules verbatim: JS branch selection (never `hidden md:flex` duplicates), agent pane `visible`-collapse, `sessionId:startedAt` keying. Any "drawer" or floating-panel reorganization of the dock must render the terminal **once**.

### 2.5 xterm palette is read from `--aw-term-*` CSS vars at runtime — BREAKS (wrong/blank terminal colors) if the theming rework renames or re-scopes them

- `AgentTerminal.tsx:321-371`: `THEME_TOKENS` maps every xterm theme slot (background, cursor, selection, 16 ANSI slots, scrollbar) to `getComputedStyle(element).getPropertyValue("--aw-term-<suffix>")`; **no fallbacks by design** — a missing token leaves the slot to xterm's defaults.
- `agent-terminal.css:25-54`: the tokens are **deliberately hard-coded and theme-independent** ("One palette, not two… dark-theme values are used verbatim rather than referencing the variables", `agent-terminal.css:5-23`).
- **Handling**: the token-file rework must keep the `--aw-term-*` family, its file, and its always-dark policy untouched (optionally retune only `--aw-term-cursor`/`--aw-term-selection` to the new accent, in that one file). Do not "theme-aware-ify" it in the OpenMouse theme sweep, and do not delete `styles/agent-terminal.css` in a CSS consolidation.

### 2.6 The canvas reads ~dozens of `--aw-*` vars by name from TSX and `index.css` — BREAKS (invisible edges, default-colored nodes, black minimap) if tokens are renamed

Evidence (all name-dependent, all silently degrading — a missing CSS var in `stroke:`/`fill:`/`color:` yields no paint or inherited color, and no test catches a *renamed* token because tests also reference the same names):
- `CustomEdge.tsx:66-112` `presentationFor`: `var(--aw-status-running|success|error|warning)`, `var(--aw-border)`; `CustomEdge.tsx:255` rest stroke; the fill overlay + head circle ride `--aw-dur-edge-fill` (see 2.8).
- `BaseNode.tsx:54-140+`: statusConfig borders `border-[color-mix(in_srgb,var(--aw-status-*)_…)]` (arbitrary-value classes — a broken var() inside them makes the whole class unparseable), glow tokens `shadow-glow-*` (mapped in `index.css:258-262`), surfaces, `handleColor: "var(--aw-status-*)"`.
- `index.css:334-486`: ReactFlow overrides — canvas bg, node defaults, edge-path stroke, edge-text fill, Controls/MiniMap chrome, selection pane — every one var(--aw-*)-driven; plus handle CSS `--aw-handle-color` (`index.css:567-599`, set from `NodeHandle.tsx:55`).
- `WorkflowCanvas.tsx:2130` Background dots `color-mix(in srgb, var(--aw-text-muted) 22%, transparent)`; `WorkflowCanvas.tsx:1853-1880` minimap node colors; `RunMiniMap.tsx:40-41` defaults.
- `HTTPRequestNode.tsx:97-99` + `constants/NodePalette.ts:2-4` method chips (`text-method-*`/`bg-method-*` — note these compile from **static hexes** in `@theme`, `index.css:221-227`, not from `--aw-method-*`; the node *tile hue* uses the theme-aware `var(--aw-method-post)` and `node-chrome.test.tsx:24-41` asserts `slab().style.borderTopColor === "var(--aw-method-post)"`).
- `MainFooter.tsx:6-12` status dot map; `StatusBadge.tsx:19-58`; `Button.tsx:13-70` four intent maps of token utilities.
- **Handling**: rule stated up front — **no `--aw-*` renames**. Where OpenMouse's token set adds concepts (ink-0/solid-1/solid-2/surface steps/well/glint/lit), introduce them as *new* `--aw-*` names (`--aw-ink-0`, `--aw-lit`, …) or map them onto existing roles; sweep-verify with `grep -o "var(--aw-[a-z-]*)" app/src -r | sort -u` before/after each phase and confirm every name still resolves in all 7 themes.

### 2.7 The floating bar must not become a staged-changes bar — BREAKS the save model (owner decision, restated as a hazard because it is OpenMouse's signature and the easiest thing to over-copy)

- `useAutoSave.ts:210`: the 700ms trailing-edge debounce is the app's save path; the **only** manual paths are the toolbar Save and Ctrl+S (`AGENTS.md`, `WorkflowCanvas.tsx:2191-2192` onSave → `saveWorkflow(false)`; `keyboardShortcuts.ts:16-20` ⌘S).
- The guard is behavioural and textual: `UnsavedChangesDialog`/`PendingEditsStore.confirmCloseAll` (`main.tsx:31`), `CanvasSettingsPanel.tsx:77` copy "Save changes automatically about 700 ms after you stop editing" (+ `CanvasSettingsPanel.test.tsx:38`), and the tutorial curriculum literally teaches the debounce (`constants/tutorials/firstSteps.ts:96,259`).
- **Handling**: reuse the pill's *visual* for a transient status ("Saving…", run progress) or nothing at all. Never introduce Apply/Revert wiring, never add a second save path, never stage node edits — an OpenMouse-faithful pending bar that captures node edits and requires Apply would also *fight* the autosave (two writers to the same draft).

### 2.8 Green accent vs light theme WCAG, and green accent vs "pass" semantics — BREAKS contrast tests / misreads run status

- Computed: `#5dde89` relative luminance ≈ 0.564 → **≈ 11.4:1 on `#0c0d0f`** (dark ground — fine) but **≈ 1.6:1 on `#fbf8f3`** (light page). APIWeave uses the accent **as text** (`text-primary` links, secondary-button labels, `dark:text-primary-light`), and `theme-contrast.test.ts:39` holds **accent to 4.5:1 on all three surfaces in both themes**. A single green accent therefore fails the light theme outright — which is exactly why OpenMouse's own `light` theme uses `#c4581f` (`01 §2.4.3`): **the accent is per-theme; green is the dark/default accent only.**
- Semantic collision (canvas): pass is green (`--aw-status-success` `base.css:87,232`; assertion pass socket pinned `AssertionNode.tsx:305-313`; success glow `BaseNode.tsx:86-103`; success edge `CustomEdge.tsx:75-82`; footer completed `MainFooter.tsx:9`), and the accent is selection/focus/live-connection (`--aw-glow-select` `base.css:180-181`; `connectionLineStyle` `WorkflowCanvas.tsx:221-225`; handle-approach halo `index.css:584-593` — note that halo is *already* `var(--aw-primary)` and doubles as "you can connect here"). With accent == success green: a **selected** node is indistinguishable from a **passed** node; the dashed connection line in flight reads as a traversed-pass edge.
- `status-hue.test.ts:67-81` guards only running-vs-success/error (>25°) — nothing today guards accent-vs-success, so the breakage would be *silent to CI*.
- **Handling**: per-theme accent (dark themes: `#5dde89`; light: a re-derived brand green dark enough to clear 4.5:1, e.g. OpenMouse's light-accent strategy or a deep green ≈ `#16803c`-family); keep `--aw-status-success`/`--aw-method-get` at hues distinct from the accent; add the accent-vs-success hue-gap guard to the doctrine test rewrite (phase 0, not later).

### 2.9 Contrast guard tests parse `base.css` structure — BREAKS on token-file restructuring, not just on bad colors

- `styles/__tests__/themeTokens.ts:26-31` slices `base.css` at the literal marker `.dark,` — move/rename that selector and every computed pair reads the wrong theme.
- `theme-contrast.test.ts:70-118` also asserts **structural regexes against `index.css`**: `--color-primary-light: var(--aw-primary-light)` (line 95-96), `--color-status-*: var(--aw-status-*)` (109-114), "dark redeclares the tint but not the neutral roles" (74-79), and "border alpha < 1 while overlay is opaque in dark" (82-89).
- `node-layer-contrast.test.ts:66-82` additionally pins `--aw-node-text-muted` ≥ 4.5:1 on raised in light *and* strictly quieter than the title — a palette that flattens the text ramp fails it.
- **Handling**: phase 0 (doctrine) rewrites these expectations *together with* the new `base.css`/`index.css`, and phase 1 must not change the *structure* (selector markers, mapping lines, per-theme redeclaration pattern) only the *values*. If per-theme blocks become `[data-interface-theme="oled"]`-style, the light/dark slicing in `themeTokens.ts` needs a theme parameter — do that in phase 0/1 together, never as a drive-by.

### 2.10 Edge motion is runtime-clocked — BREAKS (edge reveal desyncs from playback) if motion tokens are "harmonized"

- `runChoreography.ts:43-46`: `EDGE_FILL_CSS_VAR = "--aw-dur-edge-fill"`; `useRunChoreography.ts:46-52` writes it onto `documentElement` per playback tempo and removes it after.
- `index.css:278-279`: `--animate-edge-fill: aw-edge-fill var(--aw-dur-edge-fill) var(--aw-ease-travel) forwards`; `node-motion.css:89-93`: `.aw-edge-fill` transitions `stroke-dashoffset var(--aw-dur-edge-fill) var(--aw-ease-travel)`.
- `edge-motion.test.ts:113-131` requires the head to be mounted exactly for one traversal and unmounted by `transitionend` on `stroke-dashoffset`; `edge-motion.test.ts:84-111` requires no `animated: true` flag and no pinned stroke outside `CustomEdge.tsx` anywhere in `src/components`+`src/adapters`.
- **Handling**: the motion retune (element #14) must leave this var name, its default (`base.css:199`, 700ms), the `forwards` fill, and the transition (not animation) formulation intact. A blanket reduced-motion `transition: none` would strand the mounted head — `node-motion.css:139-145` exists precisely to forbid that.

### 2.11 `minWidth: 800` + fixed 248px sidebar + toolbar density — CHANGES BEHAVIOUR (crushed canvas) unless re-derived

- `electron/main.ts:344-354` (window floor rationale), `CanvasToolbar.tsx:56-93` (the toolbar sheds labels via measured density — safe at any width, this one is fine), `NodeModalShell.tsx:121-144` (modal split min 360+340 — fits at 800 only without extra chrome), `WorkspaceCanvasPane.tsx:76` (right panel min 280).
- **Handling**: as 2.3 — raise the floor or auto-collapse; also re-check `Toast.tsx:35-38`'s 800px clearance comment if toast width changes.

### 2.12 Focus rings on canvas elements — CHANGES BEHAVIOUR (keyboard-operable canvas loses visible focus) if OpenMouse's box-shadow ring is ported onto them

- Current rings are `outline`-based everywhere (`base.css:387-391`, the `focus-visible:outline-2 focus-visible:outline-(--aw-primary) …offset-(--aw-focus-ring-offset)` pattern repeated across atoms/molecules; handles: `index.css:595-599`; group name/swatches: `index.css:813-859`; xterm wrapper: `agent-terminal.css:100-103`).
- OpenMouse instead draws focus as `box-shadow: var(--focus)` (`01 §2.5`, `base.css:32-34` of the reference) — and it needs an *outline* fallback for elements whose box-shadow is already used for "raised" styling (`01 §7.1`).
- APIWeave's node layer **already spends box-shadow on semantics**: the glow layer (`shadow-glow-*`), node-raised (`--aw-shadow-node-raised`), the selection ring (`--aw-shadow-node-selected: 0 0 0 2px var(--aw-primary)`, `base.css:121`). Porting a box-shadow ring onto the same elements would overwrite the status glow.
- **Handling**: keep outline rings; recolor via `--aw-primary`. If the OpenMouse gap-ring look is wanted, implement it as an *additional* outline (e.g. `outline: 2px solid var(--aw-primary); box-shadow: 0 0 0 2px var(--aw-surface)`) only on chrome controls, never on `atoms/flow/*` or node components. `accessibility.spec.ts` (axe WCAG21AA at 1440×900) will catch regressions — keep it green.

### 2.13 Keyboard shortcuts: one registry, no raw listeners — BREAKS the shortcut help/palette contract if new components self-register

- `useKeyboardShortcuts.ts:74-82` is the single document `keydown` listener; `constants/keyboardShortcuts.ts:8-162` is the table the help dialog and command palette print, so "a shortcut cannot work without being listed or be listed without working".
- The canvas consumes Delete/Backspace via ReactFlow (`WorkflowCanvas.tsx:253`), and the only sanctioned raw listener is `CompactShell`'s Escape (`MainLayout.tsx:236-244`).
- **Handling**: the help launcher (#6) and any new floating-bar shortcuts must enter `KEYBOARD_SHORTCUTS` + the handler; OpenMouse's Escape-everywhere pattern must be layered *after* the registry match (or inside the components' own dialogs, as Headless UI already does).

### 2.14 Theme-attribute switch: `dark:` utilities, sonner, and native chrome all key off the boolean — CHANGES BEHAVIOUR (mixed-theme chrome) unless `.dark` stays

- `App.tsx:286-296` toggles `.dark` + `data-theme`; `index.css:43` defines the `dark:` variant off the class; 1,916 `dark:` utilities in 226 files (`04 §2.3`); `Toast.tsx:34` sonner theme; `App.tsx:307` `applyChrome({dark, dimmed})` → `window_chrome.ts` binary palette; `main.ts:341,355` boot-time background from `nativeTheme`.
- **Handling**: as element #13 — every non-light theme also sets `.dark`; the `system/light/dark` preference resolves to a slug; `applyChrome` stays boolean unless per-theme native colours are wanted; `index.html:8` `theme-color #09090b` becomes per-default-theme (static meta is fine for the default; the pre-paint script can rewrite it).

### 2.15 e2e + unit tests pin structure, not looks — a list of what must be updated *with* each phase (not after)

- Class/DOM assertions: `atoms.test.tsx` (Button/Badge/Toggle/Spinner classes — phase 2), `sidebarRows.test.tsx` / `SidebarRowActions.test.tsx` (phase 3 sidebar rebuild), `CanvasToolbar.test.tsx`, `TabBar.test.tsx`, `MainFooter.test.tsx`, `GitAvatar.test.tsx`, `molecules.test.tsx` (phase 2).
- Source-scan guards: `design-tokens.test.ts` (no hex in TSX — **keep**; it is what makes the whole token strategy enforceable), `edge-motion.test.ts` + `BaseNode.test.tsx` + `node-chrome.test.tsx` (node layer — untouched by design), `theme-contrast.test.ts` + `node-layer-contrast.test.ts` + `status-hue.test.ts` (phase 0 rewrite), `index-css.test.ts:11-36` (any new `@import` — e.g. a `fonts.css` — must sit with the other imports *before any other statement*).
- e2e: `accessibility.spec.ts:125` (axe at 1440×900 — keep aria-labels/landmarks stable), `desktop-smoke.spec.ts:35`, `node-modal.spec.ts:260-265` (768px), `node-canvas-visual.spec.ts` (screenshots re-baseline after *any* palette change, including phase 1).

---

## 3. OpenMouse elements NOT to adopt on the canvas view (or to adopt differently)

1. **The centred 1160px content column** — never on the canvas. The canvas is a spatial
   workspace: it needs every pixel of the main column, its corner fixtures are
   geometry-managed (`CanvasChrome.ts:11-56`), and the run camera aims under the floating
   toolbar via `CanvasToolbarBand = 56` (`CanvasChrome.ts:43`). **Alternative**: centred column
   on settings/tutorial/project pages only (they already render inside the opaque
   `WorkspacePageRoute` cover); canvas full-bleed, exactly as `00-index-and-plan.md` collision #5
   decided.
2. **The ASCII glow field as a visible canvas backdrop** — don't render it *into* the ReactFlow
   pane. It would sit under an opaque surface (invisible — wasted layer), and if made visible it
   adds a second composited layer under a surface that pans/zooms constantly, plus visual noise
   behind nodes during a run. **Alternative**: mount it at shell level on page routes only; the
   canvas keeps its flat sunken ground + dot grid (`WorkflowCanvas.tsx:2120-2131`).
3. **The staged-changes Revert/Apply model** — not adopted (owner decision). **Alternative**:
   the floating pill's *visual* only, for transient status; autosave + Save/Ctrl+S unchanged
   (`useAutoSave.ts:210`).
4. **OpenMouse's box-shadow focus ring on node-layer/handle elements** — their box-shadow slots
   are semantic (glow, selection, raised). **Alternative**: keep `outline` rings, recolored;
   optionally the gap-ring look on chrome controls only (hazard §2.12).
5. **The single-scroll-container shell** (`.om-content` is OpenMouse's only scroller) —
   APIWeave's layout is multi-pane by design (sidebar, agent dock, right panel, each with its
   own scroll region; `AGENTS.md` rule 16). **Alternative**: keep one scroll region per pane;
   adopt only the *scrollbar styling* (thin, `--line-3`-style thumb).
6. **`body { user-select: none }`** — OpenMouse disables selection globally so dragging sliders
   doesn't highlight labels. APIWeave's value surfaces are selection-based: the Response
   Inspector, JSON tree, Monaco, URLs in nodes/modals, terminal output. **Alternative**: skip
   it; or adopt with the same carve-outs OpenMouse needs (`input, textarea, [contenteditable],
   [role=alert/status]`) **plus** `.monaco-editor`, `pre`, and the terminal — skipping is safer.
7. **Masonry card flow for the node inspector / right panel** — the inspector's value is
   predictable vertical scanning of form fields; masonry breaks it. **Alternative**: masonry
   only on settings pages; inspector keeps `PanelTabs` + ordered cards
   (`WorkspaceCanvasPane.tsx:95-115`).
8. **Native `<dialog>` convention** — APIWeave's `Modal` is Headless UI `Dialog` with
   `initialFocus`, backdrop-dimming of the *native* controls (`Backdrop` atom +
   `WindowChromeStore`), and 34 usage sites. **Alternative**: keep Headless, adopt the
   *chrome* (radius 14, `--solid-2`, `--shadow-float`, the 180ms enter).
9. **The small-screen blocker** (`<900×600` refuses to run) — already solved structurally:
   Electron clamps `minWidth: 800/minHeight: 560` (`main.ts:353-354`) and the browser build has
   `CompactShell`. **Alternative**: nothing; keep the JS branch selection
   (`MainLayout.tsx:113`).
10. **"One primary button per view" applied literally to the canvas toolbar** — the toolbar
    holds Save **and** Run; demoting Save to ghost/neutral changes its visual weight, which is
    defensible (Run is the one primary; Save is a flush action the autosave already covers),
    but it is a product call, not a reskin. **Alternative/decision needed**: Run = primary
    (accent), Save = default raised; confirm with the owner before phase 3.
11. **Theme-scoped subtrees leaking onto the canvas** — the theme-gallery-tile trick
    (`data-interface-theme` on a subtree, `01 §2.6`) must never appear as an ancestor of the
    canvas: the canvas must always paint in the *document* theme, or run-status colours could
    resolve against a different palette mid-run. **Alternative**: scope the attribute to
    settings-gallery tiles only.
12. **13px/DM-Sans node-layer typography in the chrome pass** — node width constants
    (`--width-node-compact: 200px`, `--max-width-node: 320px`) were tuned to current metrics.
    **Alternative**: chrome-only in the type phase; node typography, if wanted at all, is its
    own pass with re-measured `BaseNode` fixtures + the `node-canvas-visual.spec.ts` baseline.

---

## 4. Recommended order and the safe first slice

### Order (each phase ships a working, fully-green app)

- **Phase 0 — doctrine + guard tests.** Rewrite the visual sections of `DESIGN.md`,
  `PRODUCT.md`, `app/DESIGN_SYSTEM.md`; update the four guard suites to the new expected
  values/structure *in the same commit that changes them*: `theme-contrast.test.ts` (+ its
  helper `themeTokens.ts` if the block structure changes), `node-layer-contrast.test.ts`,
  `status-hue.test.ts` (**keep** the running-amber rule and **add** an accent-vs-success
  hue-gap rule — hazard §2.8), `design-tokens.test.ts` (keep as-is), `edge-motion.test.ts`
  (keep as-is). Everything after this trusts these tests instead of fighting them.
- **Phase 1 — tokens + fonts (the safe slice, below).** Colour/type/motion/radii values only.
  Zero TSX edits. Canvas, terminal, modals, everything recolors through the vars.
- **Phase 1b — themes ×7 + pre-paint.** `[data-interface-theme]` blocks (OLED/mono/Catppuccin
  ×3) that re-declare the same `--aw-*` names; `.dark` stays on for all non-light; pre-paint
  script in `app/index.html`; storage migration `system/light/dark → slug`; extend
  `themeTokens.ts` slicing to per-theme if the suite is to cover all 7 (recommended: at least
  default+light+OLED+one Catppuccin in CI).
- **Phase 2 — primitives** (~25 files: `Button` intent maps, `IconButton`, `Input`,
  `TextArea`, `Select`→OptionMenu anatomy, `Badge`, `Toggle`→switch, new `Segmented`,
  `FormField`, `Card`/`Panel` materials, `Modal` chrome, `Tooltip`, `StatusBadge`,
  `ContextMenu`, `EmptyState`, `Spinner`, `Toast` config). Update `atoms.test.tsx` /
  `molecules.test.tsx` class assertions as each lands.
- **Phase 3 — shell.** Sidebar 248/68 + drag-region relocation (hazard §2.1), footer
  restyle, floating status bar, help launcher, UpdateBanner-as-news-strip visual. Invariants
  checklist for the reviewer: single JS-selected shell branch; canvas cover mechanism
  untouched; agent pane `visible`-collapsed + `sessionId:startedAt` keying; Allotment re-key
  (or split with identical semantics); `minWidth` re-derived; e2e aria names preserved;
  `WindowChrome.test.tsx`, `MainLayout.test.tsx`, `DesktopSplit.test.tsx` pass semantically.
- **Phase 4 — pages + long tail.** Centred column on page routes; settings panels to
  OpenMouse cards; sweep `dark:` redundancies (1,916) and ad-hoc `rounded*` (401) file-by-file
  as touched (not a big-bang codemod).
- **Phase 5 (optional, separate decision) — node layer.** If the owner wants OpenMouse
  materials *on the nodes* (wells, `--lit` slabs, DM Sans figures), it is its own pass with its
  own visual baselines — the node layer's doctrine (`DESIGN.md §7`, glow/motion tests) was
  deliberately excepted from the chrome reskin here.

### The safe first slice — tokens only

**Scope: change values under existing `--aw-*` names; add fonts; touch nothing in `src/components` except zero files (literally none).**

Files touched (exhaustive):

1. `app/src/styles/base.css` — both theme blocks: swap `--aw-tint-rgb`, the four
   `--aw-surface-*-rgb`, `--aw-a-*`, `--aw-primary/-light/-hover/-dark`, `--aw-on-primary`,
   `--aw-border-focus`, `--aw-status-*` (success stays green-but-distinct from the accent —
   §2.8; running stays amber), `--aw-method-*`, `--aw-branch-*`,
   `--aw-shadow-*`/`--aw-glow-*` (retuned for the new ground), chrome motion
   `--aw-transition-*` → 120/180/260 + OpenMouse easing. **Keep**: every token name; the
   `:root, [data-theme="apiweave"]` / `.dark, [data-theme="apiweave-dark"]` selector
   structure (`themeTokens.ts:26-31` slices on `.dark,`); the node-layer block
   (`--aw-node-text-muted`, `--aw-radius-node*`, `--aw-ease-*`, `--aw-dur-*`,
   `--aw-dur-edge-fill: 700ms`) — untouched in this slice. Add new material tokens
   (`--aw-ink-*`, `--aw-lit`, `--aw-well`, `--aw-glint`, `--aw-sheen`, `--aw-shadow-float`)
   for phase 2 to consume.
2. `app/src/index.css` — the two daisyUI theme blocks' hex mirrors (lines 74-144); the
   `@theme inline` **static** hexes only: `--color-primary`, `--color-primary-dark`,
   `--color-primary-hover` (lines 178-181) and `--color-method-*` (221-227 — decide here
   whether to finally route them through `--aw-method-*` so chips become theme-aware; the
   node tile hue already is); `--font-sans`/`--font-display` → DM Sans stack (229-232);
   optionally bind `--radius-xs/sm/md/lg` = 3/6/10/14 (one `@theme` addition retargets all
   401 `rounded-*` — visually large, mechanically trivial; include only if the owner accepts
   the radius change in the same slice). **Keep verbatim** the mapping lines the tests regex:
   `--color-primary-light: var(--aw-primary-light)` and `--color-status-*: var(--aw-status-*)`
   (`theme-contrast.test.ts:95-96,109-114`), the `@import` block order (12-16, asserted by
   `index-css.test.ts`), the ReactFlow/Allotment/sonner/handle CSS (untouched).
3. `app/src/main.tsx` — font imports (9-17): drop `@fontsource/inter/*`, add the self-hosted
   DM Sans variable import (new `app/public/fonts/DMSans-Variable.ttf` + OFL file + a
   `@font-face` either in `base.css` or a new `styles/fonts.css` imported at the top of
   `index.css` — if a new file, it must be an `@import` beside the others per
   `index-css.test.ts`). Keep `@fontsource/jetbrains-mono` (or self-host the same weights and
   add its OFL, per `01 §11.1`).
4. `app/index.html` — `<meta name="theme-color">` (line 8) to the new default-dark ground.
5. `app/electron/window_chrome.ts` — `WINDOW_COLORS` + `BACKDROP` (lines 10-24) mirrored to
   the new dark/light surfaces; these are main-process literals and a mismatch shows as a
   window-chrome flash (`window_chrome.ts:5-9` says exactly this). The `Backdrop` atom itself
   already uses tokens (`Backdrop.tsx:16`) — no renderer change.
6. Optional, same slice: `app/src/styles/agent-terminal.css` — retune only
   `--aw-term-cursor`/`--aw-term-cursor-accent`/`--aw-term-selection` (lines 31-34) to the new
   accent; **leave the 16 ANSI slots and the always-dark policy alone** (hazard §2.5).
7. Nothing in `App.tsx` — the `.dark`/`data-theme` effect (286-296) and `applyChrome` call
   (307) keep working because names and the boolean are unchanged.

Tests that must be updated/checked in this slice:

- **Rewrite (phase 0, landed with this slice): `theme-contrast.test.ts`** — the sweep
  recomputes from `base.css` automatically; expect failures around accent-on-light (fix by
  per-theme accent per §2.8) and around any muted-role retune; the structural assertions
  (70-118) pass *if* the mapping lines and the dark-redeclare pattern are kept.
- **Recompute: `node-layer-contrast.test.ts`** — floors over the new `--aw-surface-raised`;
  keep `--aw-node-text-muted ≥ 4.5:1` in light (test 66-82) — retune the alpha, not the rule.
- **Re-reads values, should pass unchanged: `status-hue.test.ts`** — iff running stays
  amber-family and success/error stay >25° away (light: #b45309/#15803d fine; dark: verify the
  new success pick, e.g. #4ade80 ≈ 141° vs running #facc15 ≈ 50° → 91° gap — fine; do not
  "harmonize" running into a green).
- **Unchanged, must pass untouched: `design-tokens.test.ts`** (no TSX edited → no new hex),
  **`edge-motion.test.ts`** (node-motion.css/index.css untouched), **`index-css.test.ts`**
  (import order preserved; new fonts import placed correctly), **`node-chrome.test.tsx`** and
  **`BaseNode.test.tsx`** (token names preserved), **`atoms.test.tsx`** /
  **`molecules.test.tsx`** (class-based), **`WindowChrome.test.tsx`** (h-header unchanged),
  **`MainLayout.test.tsx` / `DesktopSplit.test.tsx`** (no layout change).
- **Re-baseline: `e2e/node-canvas-visual.spec.ts`** screenshots (palette changed) and eyeball
  `e2e/accessibility.spec.ts` (axe at 1440×900) — non-text contrast of the new accent on
  canvas surfaces must clear 3:1 in both themes.
- Verification per `AGENTS.md`: from `app/` — `npm test`, `npm run typecheck`, `npm run lint`,
  `npm run build:app`; then `graphify update .`.

What this slice deliberately does **not** contain: any component/class edit, the sidebar/shell
rebuild, the 7-theme attribute mechanism, `--radius-*` binding (if deferred), the type-scale
remap, sounds, the ASCII field, the floating bar, the help launcher. After it, the app is
fully functional, fully green, and wears the OpenMouse palette — and every subsequent phase
diffs against a working product, which is the AGENTS "grow in layers" rule.

---

## Unverified / flagged items

- **OpenMouse's Sounds preference default** (on/off) — not checked in the clone before it was
  wiped; recommendation assumes default-off for APIWeave. Re-check against `02 §2.6` if it
  matters.
- **The exact count "695 `--aw-*` references in TSX"** comes from `04-apiweave-current-ui.md`
  §2.3 (grep-verified there, spot-checked here); treat as an order of magnitude, re-run the
  grep before the token-name freeze.
- **DM Sans italic usage** in the current app: not audited file-by-file; assumed negligible
  (OpenMouse ships no italic face and disables synthesis).
- **`--color-method-*` being static hexes while `--aw-method-*` are theme-aware** is read
  from `index.css:221-227` vs `base.css:94-100,238-244` and looks like an existing quirk
  (chips same in both themes); no test pins it either way. Flagging for the phase-1 decision,
  not fixing in this analysis.
- **Playwright visual baselines** live under `.omo/evidence/` (git-ignored) — re-baselining is
  a local action, not a tracked-file change; noted so it isn't mistaken for scope creep.
- The **website** (`apiweave-cloud`) is out of scope here; `05-apiweave-website-current.md`
  and `00 §7-8` cover it, including the fresh-worktree requirement.
