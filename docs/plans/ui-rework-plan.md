# UI rework plan — the OpenMouse look for APIWeave (app + website + videos)

> **Branch:** `Kaysharp42/UI-rework` (app). Website work happens in the private
> `apiweave-website` repo, on a fresh branch off its `origin/main`.
> **Last updated:** 2026-12-03, round (d) brief written.
> **Research reports:** [`docs/plans/ui-rework/`](ui-rework/) (index below).

This is the handoff document. Everything needed to continue on another machine
is here or in the reports it links: the goal, the owner's decisions, what has
landed, the invariants that must not break, and the remaining phases as
checklists.

---

## 1. Goal

Make APIWeave's desktop app **and** its website look and feel like OpenMouse
([control panel](https://github.com/OpenMouse-Project/openmouse),
[website](https://github.com/OpenMouse-Project/openmouse-landing-page)) — 1:1 in
layout, spacing, type, colour values, materials, motion and interaction
patterns — and re-shoot every marketing video and still in the new UI.

**Core features stay exactly the same.** Anything that would change how the
canvas, autosave, runs, the agent terminal, or any other feature behaves is
raised with the owner first ([§5](#5-invariants--hazards-do-not-break)).

## 2. Ground rule: clean-room

OpenMouse is **AGPL-3.0**; APIWeave is **MIT**. Owner decision: reproduce the
look 1:1 but write every line ourselves.

- **Allowed:** token *values* (colours, px sizes, durations, easing curves),
  layout measurements, behaviour descriptions, algorithms described in prose.
- **Not allowed:** copying OpenMouse TSX/CSS/SVG, its copy text, its assets
  (logos, device renders, mascot GIF, sponsor logos), or pasting code from its
  repos. The reports in `docs/plans/ui-rework/` have had every source excerpt
  removed for this reason; each cites `file:line` so it can be read at the
  pinned commit instead.
- **Fonts:** DM Sans and JetBrains Mono are OFL-1.1 and come from
  `@fontsource` packages, not from OpenMouse.
- Implementers work from these specs. When a detail is missing, read the
  OpenMouse source for *understanding*, then write our own implementation.

## 3. Owner decisions (2026-11-30)

| # | Decision |
|---|---|
| 1 | Rewrite `DESIGN.md`, `PRODUCT.md`, `app/DESIGN_SYSTEM.md` and the guard tests for the new look — **done**. |
| 2 | Accent: green `#5dde89` in dark. Light theme uses its own accent: OpenMouse's `#c4581f` failed 4.5:1, so we use **`#903e14`** (darkest step needed for accent text on 10–20% accent washes on every surface; hover `#7f3712`). |
| 3 | Themes to carry: **dark (default), light, OLED, mono, Catppuccin Frappé / Macchiato / Mocha.** Skip `miku` and `nier-automata` (third-party character IP). |
| 4 | **Keep 700ms autosave + Save button + Ctrl+S.** No staged Apply/Revert. OpenMouse's floating pending-changes bar is reused as a *display-only* status bar. |
| 5 | Core features stay the same; anything that would break the canvas etc. is reported first. |
| 6 | Website = `apiweave-website/apps/web`. Scope: full rework **plus a video rework** (all videos and stills re-shot in the new UI). |
| 7 | **No top bar, 1:1.** `MainHeader` goes away: drag region → top of the sidebar; native window controls float in the corner with content insets; Save/Run → canvas-local toolbar; global nav → sidebar. Autosave/Save/Ctrl+S behaviour unchanged — only the button moves. Needs testing on Windows, macOS, Linux. |
| 8 | **Neutral selection, green = passed.** Green is the chrome accent. On the canvas, selection/focus/handles/connection line use a neutral ink (`--aw-select`); green only ever means "passed". |
| 9 | Website notes may live in this public repo with local paths scrubbed. |

Later decisions (answered by the owner on 2026-12-01):

- **Logo.** *Decided 2026-12-01:* keep the teal logo as the brand mark for now; revisit with the website work.
- **Default theme.** *Decided 2026-12-01:* stays `system` (follows the OS). Phase 1b adds themes without changing the default.
- **Node layer (Phase 5).** *Decided 2026-12-01:* yes — bring the materials onto the nodes in Phase 5.
- **Help launcher.** *Decided 2026-12-01:* not now — Tutorials already sits in the sidebar footer.

## 4. Status

| Phase | What | State |
|---|---|---|
| R | Research: OpenMouse app + website, APIWeave app + website, impact analysis | ✅ done — reports 01–06 |
| 0 | Doctrine: `DESIGN.md`, `PRODUCT.md`, `app/DESIGN_SYSTEM.md`, `apiweave-context.md`, guard tests | ✅ done |
| 1 | Tokens + fonts (values only, no component edits) | ✅ done |
| 1b | Themes ×7 + pre-paint theme init | ✅ done |
| 2 | Core primitives (~25 components) + 13px type scale | ✅ done |
| 3 | Shell: 248/68 sidebar, no top bar, floating status bar, toasts, ASCII field | ✅ done (manual window testing on the three OSes outstanding) |
| 4 | Pages + long tail (settings, run views, node inspector cards, `dark:`/`rounded*` sweep) | ✅ done (manual window testing still outstanding) |
| 5 | Node layer materials (owner: yes) | ✅ complete — owner sign-off 2026-12-02; push pending; assertion-results wiring is a post-Phase 5 follow-up |
| (d) | Round (d): Appearance + theme gallery, Runs tab, project move, node kind naming ([`09-round-d.md`](ui-rework/09-round-d.md)) | ☐ brief written 2026-12-03 |
| W1–W3 | Website rework | ☐ |
| V | Video + stills rework | ☐ (app Phases 2–3 are done, so it can start; the default theme stays `system`, so footage can pick either light or dark) |

### What Phases 0 + 1 changed

- `app/src/styles/base.css` — all palette values replaced under the **same token names**: OpenMouse default theme in `.dark`, OpenMouse light (accent adjusted) in `:root`. New tokens: `--aw-select`, `--aw-ease-chrome`, `--aw-shadow-float`, `--aw-lit`, `--aw-well`, `--aw-inset`. Chrome motion 120/180/260ms on `cubic-bezier(0.2,0.7,0.2,1)`. Chrome radius tokens 3/6/10/14px. `--aw-text-primary` is now its own value per theme. Fonts → DM Sans Variable (`opsz` 14, `font-synthesis: none`).
- `app/src/index.css` — daisyUI theme mirrors updated; `--color-primary` and `--color-method-*` now `var()` (theme-aware); unused `--color-primary-dark`/`-hover` removed; shadow utilities alias the tokens and add `shadow-float`/`shadow-lit`/`shadow-inset`; **`.react-flow` redeclares `--aw-primary`/`-light`/`-hover` as `var(--aw-select)`** (the No-Accent Canvas Rule).
- `app/src/main.tsx` + `app/src/types/CssModuleDeclaration.d.ts` — `@fontsource-variable/dm-sans/opsz.css` replaces `@fontsource/inter` (devDependency — renderer-only packages must be devDependencies, `runtime_dependencies.test.ts`).
- `app/electron/window_chrome.ts` (+ test), `app/index.html` — native frame colours and `theme-color` mirror the new surfaces.
- `app/src/styles/agent-terminal.css` — background, cursor and selection only; ANSI slots untouched.
- `app/package.json` — removed the dead `capture:*` scripts (pointed at `app/tools/marketing-capture/`, deleted in `7749e393`).
- Tests: `status-hue.test.ts` (+ canvas selection is neutral, canvas swaps the accent), `node-layer-contrast.test.ts` (selection uses `--aw-select`), `theme-contrast.test.ts` (+ accent text on 10/15/20% accent washes).
- Verified: `npm test` (440 files green), `typecheck`, `lint`, `build:app`, Playwright `accessibility.spec.ts` + `node-canvas-visual.spec.ts` (15/15).

### What Phase 2 changed

- **Type scale** (`index.css` `@theme`): `--text-*: initial` clears Tailwind's steps; the scale is `text-2xs` 11 / `text-xs` 12 / `text-body` 13 / `text-heading` 15 / `text-title` 22 / `text-figure` 30. Every old `text-sm/base/lg/xl/2xl/3xl` was moved to its role; `body` is 13px / 1.45. ESLint (`eslint.config.cjs`) rejects the cleared steps and arbitrary sizes.
- **New tokens** (`base.css`, both themes): `--aw-btn`/`-hover`, `--aw-shadow-btn`, `--aw-shadow-primary`, `--aw-key`, `--aw-shadow-key`, `--aw-glint`, `--aw-surface-float(-rgb)`, `--aw-dur-chrome-*`. Utilities: `bg-btn`, `bg-btn-hover`, `bg-key` (`@utility`, because they are `background` shorthands), `shadow-btn/-key/-primary`, `bg-well`, `bg-glint`, `bg-surface-float`, `bg-surface-hover` (tint 8%), `duration-chrome-*`, `ease-chrome`.
- **Bug fixed on the way:** `duration-(--aw-transition-fast)` put a curve inside `transition-duration` (invalid, so 0s) — those transitions never ran. Now `duration-chrome-fast ease-chrome`.
- **Primitives:** Button (`primary`/`secondary`/`ghost`; `outline` and `neutral` folded into `secondary`), IconButton (30px default; `outline` removed), Input/TextArea/Select (`atoms/fieldClasses.ts`), Toggle (switch; `role="switch"`, `variant`/`size` removed), new `Segmented` molecule (replaces six button groups), ButtonSelect (owns the option-menu look; `buttonClass` is extras only), Card, Panel (`docked` prop), PanelTabs (well strip), Modal, SlidePanel, Tooltip, ContextMenu, CanvasNodeContextMenu, every Headless UI menu/popover, ConfirmDialog, PromptDialog, CommandPalette, Badge (`running` variant added), StatusBadge, Spinner (Loader2), EmptyState, sonner Toaster (styled through its CSS variables; `visibleToasts={4}`).
- **Removed:** `utils/iconButtonStyles.ts` (dead), daisyUI `label`/`toggle`/`select`/`loading` from the include list, `uppercase` and positive tracking in the chrome.
- **Left for Phase 5 (node layer):** uppercase/tracking in `nodes/NoteNode.tsx` and `atoms/flow/StreamOutputHandle.tsx`. Node title sizes moved with the scale (BaseNode 16→15px, NoteNode 14→13px); `BrowserNode`'s "needs secret" chip follows the Badge atom.
- **Tests:** Toggle queries are `role="switch"` (unit + `e2e/git-sync-status.spec.ts`); `Toast.test.tsx` covers the float variables; `theme-contrast.test.ts` sweeps the float surface.
- **Known, unchanged:** light status labels on their own 10% wash measure 3.7–5.2:1 — the same wash the old badges used, and above the 3:1 status-label floor in `theme-contrast.test.ts`.
- Verified: `npm test` (439 files green), `typecheck`, `lint`, `build:app`, Playwright `accessibility.spec.ts` + `node-canvas-visual.spec.ts` (15/15).

### What Phase 3 changed

Commits `5194b06a`, `1739794d` (ASCII field), `c0764dd0` (no top bar),
`1fdcedc4` (one sidebar), `d4145a50` (overlay as a modal), `ae2058ba`
(status bar, toasts, page column).

- **No top bar.** `MainHeader` is deleted. There is no replacement strip: each main-column route's own first row (tab bar, canvas welcome row, page drag row, update banner, tutorial heads) is the window drag surface, with its controls `no-drag`. One row height, `--aw-top-row` (36px, 40px on macOS, `index.css`), lines up the sidebar head and the main column. Drag rows reserve the native controls with `.aw-drag-row` / `-4` / `-6` (`padding-right` + `--aw-native-controls-inset`, non-zero on win32/linux only).
- **Native controls.** `window_chrome.ts` `TITLE_BAR_HEIGHT` 48 → `NATIVE_CONTROLS_HEIGHT` 36 (keep it equal to `--aw-top-row`). Windows/Linux keep `titleBarOverlay`; macOS uses `trafficLightPosition: { x: 12, y: 13 }`, which puts the lights inside the 68px rail's top row (the rail hides its brand mark there; the expanded head pads left).
- **Window chrome ownership.** `WindowChromeStore` `headerOwnsChrome` → `shellOwnsChrome` (`useOwnWindowChrome()` in `MainLayout`). The standalone `TitleBar` now only renders outside the shell (404, setup), and the `.desktop-shell` height rules were re-pointed at `--aw-top-row` for it (zeroed under `.chrome-merged`).
- **One sidebar.** `AppNavBar` is deleted; `Sidebar` = `SidebarHead` (drag row + brand) → `SidebarNav` (Workflows, Projects, Agents, Settings; collapse control) → `SidebarHeader` + section list (expanded only) → `SidebarFooter` (git sync, accounts, theme, Tutorials; icon column in the rail). 248px / 68px from `constants/SidebarNav.ts` (`SidebarWidths`), preference persisted in `NavigationStore`, Ctrl+B toggles. Active row = lit plate (`bg-surface-raised shadow-lit`) + accent icon.
- **Sidebar beside the split, not in it.** `SidebarDock` is a plain flex column before the agent|canvas `Allotment`; the split is no longer re-keyed on collapse, which used to remount the canvas (guarded in `DesktopSplit.test.tsx`).
- **Auto-rail and overlay.** Below 1024px (`AUTO_RAIL_QUERY` in `useSidebarChrome.ts`, which covers the 800px window floor) the sidebar is the rail without writing the preference. A section click in the rail, or Ctrl+B while auto-railed, opens the sidebar as a temporary overlay (a placeholder holds the rail's slot so the canvas does not shift). Only the collapse control and Ctrl+B on a wide window write the preference; Settings navigates without an overlay. While open the overlay is a modal: `role="dialog"`, `aria-modal`, named by the sidebar's `<aside>` (`aria-labelledby`), Headless UI `FocusTrap` with InitialFocus + TabLock + RestoreFocus. `FocusLock` is deliberately off: it pinned Tab on TabLock's end guard and blocked the row `ContextMenu` portalled into `<body>`. Escape is handled on the overlay and ignores events from portalled descendants. Renames: `mobileSidebar*` → `sidebarOverlay*`, `constants/AppNavBar` → `constants/SidebarNav` (`SidebarNavItems`, `SidebarWidths`), `AppNavBar*` types → `SidebarNavItemConfig` / `SidebarWidthConfig`.
- **Floating status bar.** `layout/StatusBar.tsx`: a float at the bottom centre of `<main>`, 16px up, 30px tall (`StatusBarGeometry` in `constants/CanvasChrome.ts`), `pointer-events-none`, `z-20`. Run state from `RunStatusStore` (the only `role="status"` live region); save state ("Saved" / "Unsaved changes" from the active tab's `isDirty`) only while the canvas is in front. Display-only, no controls. The run status left `MainFooter`, which now holds only the version button (About).
- **Run-follow pill** sits above the bar (`StatusBarClearance` = 54px) with a fixed `RunFollowPillHeight` (33px).
- **Toasts** bottom-right, `ToastOffsets` bottom 86px (footer 32 + clearance 54), right 56px (clears the canvas action stack), 180px while the canvas is in front with the minimap on. `CanvasSurfaceStore` (zustand) replaces `CanvasSurfaceContext` so the toaster can read canvas coverage; the cover mechanism itself is unchanged. The sonner `no-drag` workaround in `index.css` is gone with the header.
- **Page routes.** `layout/PageColumn.tsx`: one `--aw-top-row` drag row (`aw-drag-row-6`, holds breadcrumbs/actions via `head`) above a centred column, `max-w-[1160px]`, 24px side padding. `PageTitle` (22px title, subtitle, icon, actions) sits in the column below the row, because a title block would make the row taller than the sidebar head. Used by the settings, environments, secrets, version history, project and tutorial pages. `WorkspacePageHeader` is deleted. The canvas stays full-bleed.
- **ASCII field.** `atoms/AsciiField.tsx` + `utils/asciiField.ts`: clean-room canvas implementation of `03-website.md` §7.5 — seeded value noise and a glow from just past the top-right corner, 40 rows, 24–104 columns at 42% of the host width, 11px JetBrains Mono. It sweeps in once (rows from the right, top first, 520ms), then is static; reduced motion and a hidden document paint it in place. Re-reads `--aw-primary` on theme change, follows `devicePixelRatio`, `aria-hidden`, no pointer events. Mounted only by `layout/PageRouteFrame.tsx` (the opaque surface page routes paint over the kept-mounted canvas), never on the canvas.
- **Tutorial copy** (`constants/tutorials/*`) points at the sidebar footer and the canvas toolbar instead of "the header".
- **Tests:** `SidebarFooter.test.tsx` (was `MainHeader.test.tsx`), `SidebarNav.test.tsx` (was `AppNavBar.test.tsx`), new `SidebarHead`, `SidebarDock`, `StatusBar`, `PageColumn`, `PageRouteFrame`, `AsciiField`, `asciiField`, `CanvasChrome` tests; `WindowChrome`, `MainLayout`, `DesktopSplit`, `NavigationStore`, `Toast`, `MainFooter` tests updated; new Playwright `e2e/sidebar-overlay.spec.ts`; `desktop-smoke`, `git-sync-*` and `node-modal` specs updated for the new aria names.

### What Phase 4 changed

Commits `3902b682` (primitives), `c8ee7959` (settings I), `552d5e74`
(settings II), `a4885e6c` (environments and secrets), `fcf0a7c7` (version
history), `dd09e859` + `ccb70460` (project), `c8199267` (node modal I),
`266dd097` (node modal II), `6a6d2905` (right panel), `fc633363` (tutorials),
`c2775390` (save states), `77932878` (run views), `c7004620` (footer and
About), `166028f3` (sidebar settings), `95712ee2` (first fix batch),
`c48aab61` + `e7230bb0` (review fix batches Y1/Y2), then the cleanup slice.
The brief is [`07-phase4-pages.md`](ui-rework/07-phase4-pages.md).

- **Shared primitives.** New `SettingRow`, `SwitchRow`, `RowList`/`ListRow`,
  `KeyValueList`, `Notice`, `FigureStrip` and `ActionMenu`; `Card` gains
  `description`, `flush`, `footer` and `headingLevel` (default 2), `Panel` gains
  `header`, `PageColumn` gains `size` (wide 1160 / narrow 880), `PageTitle` gains
  `meta` and the 600/−0.01em weight, `Input` gains `variant="bare"`.
  `StatusBadge` loses its live-region role; `constants/runStatus.ts` is the one
  Passed/Failed/Cancelled map. `ToggleSetting` is deleted. **`FormField` now
  names its control:** `fieldControlContext` moves `id` and
  `aria-describedby` off the wrapper onto the first `Input`/`TextArea`/
  `Select`/`Toggle`, which gives ~200 fields a screen-reader name and fixes the
  unnamed switches in the node modal (§1.3, §4.9).
- **App settings.** One centred 880px column of `Card`s, rows inside
  (`Card flush` + `divide-y`), per-section `width` deleted. The section title
  is "MCP server" (swept through four tests), and **Settings › About** is new
  (`AboutContent` split out of `AboutDialog`, `AboutSettingsPanel`). The update
  policy is a `Segmented` with the selected option's description; the browser
  and environment pickers are `ButtonSelect`s. Network keeps its explicit Save
  (main validates the certificate files). Load failures are `Notice`s with
  `aria-busy` on the card, never a skeleton.
- **Environments and Secrets.** One collapsible `Card flush` per workspace with
  `ListRow` rows, a details card on the right built from `KeyValueList`, and
  the new delete-environment `ConfirmDialog`. The Secrets `<table>`, its Scope
  column and the two scope badges are gone (`ScopeBadge`,
  `EnvironmentScopeBadge` deleted). Rows are visible on focus, not hover-only.
- **Version history.** Narrow column, the inner duplicate `Panel` removed;
  Track / Sync / Remote / Stop tracking are cards, remote details a
  `KeyValueList`, notices `Notice`. `MergeCompare`'s editor sits on the field
  well over the dialog float.
- **Project.** `useProjectRun` holds the run state and `ProjectRunPanel` became
  `ProjectRunCards` (Latest run + Run history). Run project and the environment
  picker moved into the title row; the latest run is a `FigureStrip` plus
  `ListRow`s; exports and "Assign existing…" are `ActionMenu`s; the hand-rolled
  dropdown and its `inset-0` catcher are gone. The colour tile's invalid
  `"var(--aw-primary)" + "20"` fallback is fixed. The page gets a unit test.
- **Node modal.** Opaque request bar (no backdrop blur), the node name as a
  bare `Input`, every boolean a `SwitchRow`, previews and bodies in wells,
  dashed placeholders as `EmptyState`, `KeyValueList` in
  `BrowserOutputPanel`, status-code badges coloured by class. The JSON tree is
  `JSON_EDITOR_THEME`, a constant of `var(--aw-*)` roles in all seven themes
  (`useJsonEditorDarkTheme` deleted). Controls a `FormField` cannot name pass
  their own labels (WCAG 2.5.3 fixes, form-data rows named per row). Monaco:
  language features trimmed to JSON/JavaScript/GraphQL **plus XML for SOAP**,
  the overview-ruler cursor is off on every editor, the caret is the accent
  again, the theme observer is disposed on HMR, and the JSON tree takes
  Monaco's own default font size (12px macOS / 14px elsewhere).
- **Right panel.** One 48px header row (`PanelTabs` text-only, so three tabs fit
  at 280px), the empty-title `Panel` header gone; the Settings tab's search box
  and hand-rolled project dropdown become one `SettingRow` + `ButtonSelect`
  (with a loading state and a feedback path); Variables and Functions swept
  onto wells and `Badge secondary`; `SearchInput` replaces the raw search field.
- **Tutorials.** 320px library at ≥1024px, 72ch reading measure, title weight
  fixed, "Back to workspace" in the drag row, "All lessons" only. A fill page's
  status-bar clearance is now an opt-in `aw-page-scroll` class instead of
  `PageColumn` padding every nested scroller.
- **Run views.** `HistoryModal` is a `ListRow` list with one `ActionMenu` per
  run ("Export JUnit XML", "Export HTML report", "Delete run…") and shared
  status labels; `RunTimelinePanel` shows node names (`nodeLabels` memo in
  `WorkflowCanvas`), a `FigureStrip`, amber running bars and `aria-pressed`
  rows; `LoadRunDialog` swept.
- **Shell and long tail.** Footer strip removed; version/About live in the
  sidebar footer (expanded and rail) and Settings › About. Status bar reports
  "Saving…" / "Save failed" (display-only). The sidebar settings list marks
  `aria-current="page"`. **Ctrl+B is a shell shortcut** (`useSidebarShortcut`),
  so it opens the overlay on Settings pages too, where the canvas's shortcuts
  stand down. `ButtonSelect` no longer dims while loading; the keyboard focus
  ring is no longer cancelled by `outline-hidden` on the prompt field, palette
  row and note title; derived copy is sentence case.
- **Sweep.** `dark:` utilities in `app/src` went from 1,567 at the start of
  Phase 4 (1,916 before the rework) to 809, by
  touching files, never a codemod; what remains is in files Phase 4 did not
  own — the node canvas (Phase 5), the agent dock and the legacy import modals
  — plus a few genuine alpha steps. `DetailField`, `DetailsPanel`,
  `ErrorBanner`, `useDarkMode` and `timelineBadgeStatus` (no production caller)
  are deleted.
- **Tests:** a case per new primitive in `molecules.test.tsx`; new
  `WorkspaceProjectPage`, `WorkflowSettingsPanel` and
  `RunTimelinePanel` tests; `jsonEditorTheme`, `useSidebarShortcut`,
  `monacoTheme` token-parse and `float-hover` guard tests; the FormField rename
  swept through every suite; e2e `sidebar-overlay` (Ctrl+B on Settings),
  `node-modal`, `settings-pages`, `git-sync-*`, `accessibility`, `tutorial`,
  `canvas-undo` and `desktop-smoke`. Verified: `npm test`,
  `npm run typecheck`, `npm run lint`, `npm run build:app` (all green), and the
  full Playwright suite.

### What Phase 5 changed

Commits `4a3d2bf5` … `b8c3fdfe`, then this slice's spec and docs. The brief is
[`08-phase5-nodes.md`](ui-rework/08-phase5-nodes.md).

- **0 — foundation** (`4a3d2bf5`). Node tokens: the lit slab (ring plus a 1–2px
  contact shadow instead of a blurred drop), the node radius family on the
  chrome steps (14/6/6/3), `--aw-node-wash` (6% light, 0% dark) and
  `--aw-edge-idle` (3:1 on the sunken ground), and a full-strength selection
  ring. The canvas CSS block: one transparent wrapper reset for every node type
  (the square dark plates are gone), the dark `.react-flow` ground override
  deleted, an edge baseline, the scoped keyboard-focus outline, the socket-label
  reveal, and floats for Controls and the minimap frame. `BaseNode` loses the
  kind cap, the tinted tile and the idle glyph, gains `invalid`, and reveals ⋯
  on hover/focus/selection; `NodeRunStrip` gains figures and the rest-line
  fallback; node fields become wells; `ScrollableNodeTextArea` gets a
  keyboard-only ring; `OpenNodeEditorButton` gets `button`/`frame` appearances;
  new `NodeChip`, `SocketLabel` and `NodeHandle` `label`. New guards:
  `node-rest-quiet` (with a pending list) and `node-perf-budget`.
- **0b — review fixes** (`d1365c5c`). ⋯ fades on its own wrapper so it never
  fights the button's own transition; socket labels open inward from either
  edge; finished run lines lead with the rest line and figures.
- **A — HTTP** (`da25ee97`). The method is a word, not a hue; the status line
  leads with its figure; branches/attempts/headers/extractors are neutral
  `NodeChip`s; method select, URL and key-value fields are wells; the response
  body reads in a well. The schema-warning trigger is a warning chip and its
  popover is the float material, portalled out of the clipping slab.
  `ExtractorForm`, `FileUploadSection` and `BeautifyButton` move to atoms/field
  classes in the modal too.
- **B — assertion** (`1b0dc156`). Neutral at rest; the `1/2` / `2/2` chip only
  appears after a run (an owner follow-up changes a failed chip to `N failed`
  in Slice Y); Pass/Fail sockets are named through `NodeHandle`; `invalid` is
  the error border plus a line, not a ring that fights selection; rows sit on
  wells; the help box is quiet prose; `AssertionEditor` is swept.
- **C — flow nodes** (`355252d6`). Start/End in neutral wells, Delay figures
  first, Merge loses the fake `<select>` for a static strategy row, Call
  workflow maps on wells with outcome glyphs only where they mean something;
  the unused `nodes/index.ts` barrel is deleted.
- **D — browser + streams** (`b0479c18`). Neutral chips, "needs secret" as a
  warning tone, the screenshot in a well with `appearance="frame"`, neutral
  gRPC/SSE/WS chips, and both stream outputs labelled — `ready` on the main
  socket, `complete` on the second.
- **E — note, frame, failure** (`6249f608`). The note is a flat dashed plate
  with bare wells (`TextArea variant="bare"`) and no eyebrow; frames keep their
  six user tints with a neutral key pill, well swatches and selection-ink
  resizer; the failure tile is on node materials with a secondary Retry.
- **F — edges, fixtures, minimap** (`6ca83cc5`). Idle edges use
  `--aw-edge-idle`; the delete chip is a round key; the toolbar, run-follow
  pill, add-node stack and palette popover are floats and the "+" is secondary;
  the minimap paints through inline `style.fill` (state only) and the
  `maskColor` prop is gone.
- **V — baselines and docs** (this slice). `node-canvas-visual` gains an
  `AW_EVIDENCE_DIR` override, three themes (light, dark, Catppuccin Mocha), a
  second fixture with every kind the checkout graph lacks, and computed-style
  pins for the Phase 5 bugs. `node-rest-quiet` asserts its pending list is
  empty. `DESIGN.md`, `DESIGN_SYSTEM.md` and this file record the rules.
- **Socket labels** reveal on socket hover or focus, not node hover (owner,
  2026-12-02): on node hover the inward plates covered a narrow node's type
  chip and rest line. Landing in V.
- **Y3 — canvas, theme and docs** (the Y fix batch; canvas slice only). Frames
  keep their six tints on a per-theme `--aw-group-wash` (2% in OLED and
  Catppuccin) so a member slab always stays above its frame's interior; an
  assertion's untaken branch stays dashed instead of taking the source's
  colour; selected resting edges draw in `--aw-select`; the edge delete key
  reveals anywhere along the edge or on selection; the run-follow pill layers
  its hover tint over the float; the note's title and body share a text edge
  and its body auto-resizes with no grip; the ungroup glyph gets a key plate;
  a field nested in a well takes a raised plate in dark themes; nested modals
  return focus to their opener; and the e2e spec pins `data-node-affordance`
  plus the frame/slab separation and skipped-branch checks. Catppuccin running
  stays the chrome amber (each flavour's yellow is its warning).
- **The rest of the Y fix batch** (Y3 is above, `cd8eb8c8`). Y1
  (`69568933`): the rest line's first word is mono 500 ink; `NodeRunLine` gains
  `argumentFigure` and `prose`; the title and chips share one wrapping row (a
  chip whole or hidden); the status glyph's wrapper carries
  `data-node-affordance`; `NodeField` links its error; Merge's failed box and
  repeated count. Y2 (`6d0912f9`): the "N failed" assertion chip; streams and
  gRPC read `executionResult.error`; metrics keep only what they measure; the
  HTTP schema warning is icon-only; the browser node is capped at 288px;
  `BeautifyButton` takes a `size`. Y4 (`cd768c6e`): frame borders carry the
  tint in OLED and Catppuccin. Y5 (`073fa055`): the schema popover opens toward
  its node and closes cleanly, long URLs stay visible, and a failed node hides
  a 0 duration. The owner signed off on 2026-12-02.
- **Done after Phase 5:** the Assertion node's outcome chip, per-row
  Passed/Failed/Skipped and the "N passed / N failed" line now read the run's
  `executionResult.assertions` (the runner's `RunResult.assertions`, put on
  the node by the run hydration); nothing had ever set the old
  `data.assertionStats`, which is deleted. A result that no longer matches
  the configured rules is dropped rather than shown on the wrong row.

## 5. Invariants & hazards (do not break)

Full evidence with `file:line`: [`06-core-feature-impact.md`](ui-rework/06-core-feature-impact.md) §2.

1. **Never rename an `--aw-*` token.** ~800 references in TSX/CSS read them by name (canvas edges, nodes, minimap, xterm palette). Change values only.
2. **Canvas stays mounted across navigation** (`MainLayout.tsx` cover mechanism, coverage reported through `CanvasSurfaceStore`), or unsaved edits are lost. The same holds for the shell around it: the sidebar sits *beside* the agent|canvas `Allotment`, and the split is never keyed on sidebar state (`DesktopSplit.test.tsx`).
3. **Exactly one shell branch is mounted** (chosen in JS via `useMediaQuery`, not CSS `hidden`).
4. **Agent terminal: one `MessagePort`, one holder.** Agent pane stays mounted and is collapsed with `visible`; `AgentTerminal` keyed on `sessionId:startedAt`.
5. **xterm reads `--aw-term-*` live** from CSS (`AgentTerminal.tsx`). Keep names and the always-dark policy.
6. **Edge motion is runtime-clocked**: `useRunChoreography` writes `--aw-dur-edge-fill`. Don't "harmonise" node motion tokens.
7. **Floating bar is display-only.** Save model = 700ms autosave + Save + Ctrl+S, nothing else.
8. **No accent on the canvas.** Anything new on the canvas reads `--aw-primary` (which is the selection ink there) or a status token — never a hard-coded accent. Tokens composed at `:root` must name `--aw-select` directly.
9. **The window has no title bar; every top row is the drag region.** Since Phase 3 the sidebar head and each main-column route's first row carry `dragStyle` (`utils/windowDragStyles.ts`), with every control inside `noDragStyle`. A new route or top-row strip must do the same, be `--aw-top-row` tall (`.aw-top-row`), and reserve the native controls with `.aw-drag-row*`. `--aw-top-row` (36px) and `NATIVE_CONTROLS_HEIGHT` (`window_chrome.ts`) must stay equal; macOS `trafficLightPosition` must stay inside the 68px rail.
10. **`minWidth: 800`** (`electron/main.ts`) vs a 248px sidebar: the sidebar auto-rails below 1024px (`useSidebarChrome.ts`) without writing the user's preference.
11. **Keyboard shortcuts go through the one registry**; new components don't add raw listeners.
12. **`.dark` stays on for every non-light theme** — 809 `dark:` utilities, sonner and `applyChrome` key off it.
13. **Guard tests parse `base.css` structure** (`themeTokens.ts` slices at `.dark,`). Keep the `:root, [data-theme="apiweave"]` / `.dark, [data-theme="apiweave-dark"]` layout.

## 6. Remaining phases

Every phase must leave the app fully working and green: from `app/` run
`npm test`, `npm run typecheck`, `npm run lint`, `npm run build:app`, plus
`npx playwright test e2e/accessibility.spec.ts e2e/node-canvas-visual.spec.ts`;
then `graphify update .` from the repo root.

### Phase 2 — core primitives + type scale ✅

Done in `df6745c0`, `9c5073eb`, `6084e13e` and the docs commit after them;
see "What Phase 2 changed" in §4. Every item of the original checklist
landed. Two deviations from the checklist's wording, both deliberate:

- Secondary buttons are the raised plate (`--aw-btn` + `--aw-shadow-btn`,
  OpenMouse's `--btn`), not `shadow-lit`; floats use the new
  `--aw-surface-float` (white in light) rather than `--aw-surface-overlay`,
  which is the grey hover step in light. `DESIGN.md` §4–§5 now say so.
- Collapsible cards still unmount their body (as before) rather than keeping
  it mounted, so no behaviour changed; `DESIGN.md` §5 says so.

### Phase 3 — shell ✅

Spec: `02` §2 (shell anatomy, wireframes), `06` §2.1–2.4, 2.11, 2.14, §3.
Done in the commits listed under "What Phase 3 changed" in §4.

- [x] Sidebar 248px / 68px rail (persisted), global nav + workflow list; active item = lit plate + accent icon; auto-rail below the narrow breakpoint and at the 800px minimum window width.
- [x] Remove `MainHeader`: drag region in the sidebar head and each main-column top row, native controls floating with insets (Windows/Linux `titleBarOverlay` at 36px, macOS traffic lights in the rail), `TITLE_BAR_HEIGHT` → `NATIVE_CONTROLS_HEIGHT`. The `.desktop-shell` height rules stay, re-pointed at `--aw-top-row`, for the standalone `TitleBar` on 404/setup.
- [ ] **Still to do by hand:** dragging, double-click maximise and snap layouts (Windows 11 hover on maximise) on real Windows, macOS and Linux builds. Only unit and Playwright tests have run.
- [x] Save/Run and the environment selector → canvas-local toolbar. Already true before Phase 3 (`CanvasToolbar`); nothing moved.
- [x] Floating status bar (bottom-centre, display-only: run state + save state).
- [x] Toasts bottom-right; the sonner drag-region fix in `index.css` is removed.
- [x] Page routes centred at 1160px (`PageColumn`); canvas full-bleed.
- [x] ASCII glow field behind page routes only (`PageRouteFrame`), never inside ReactFlow; painted in place under reduced motion.
- [x] Help launcher (44px round button): not built — owner decided not now (§3).
- [x] Invariants 2–4, 9, 10 kept. `WindowChrome.test.tsx`, `MainLayout.test.tsx`, `DesktopSplit.test.tsx` and the e2e aria names updated.

Deviations from the spec, all deliberate:

- **The sidebar sits outside the split.** The plan put it inside the `Allotment`; as a pane, changing its width meant re-keying the split, which remounted the canvas. It is a fixed flex column beside the agent|canvas split instead.
- **The rail shows section icons, not list rows.** OpenMouse's rail keeps its items; ours shows the four section icons and the footer controls. The workflow/project list opens through the overlay (a rail click on a section), so a collapsed sidebar never squeezes the list into 68px.
- **Status bar placement and content.** It floats over `<main>` (the main column, not the window), 16px above its floor on every route. The save state shows only while the canvas is in front: on a page route the tab is covered, so the bar shows the run only and disappears when there is no run.
- **Toast offsets** derive from the status bar (`ToastOffsets` in `constants/CanvasChrome.ts`): 86px up, 56px in, 180px in while the canvas minimap is visible.
- **The page title is not in the drag row.** `PageColumn`'s row stays at `--aw-top-row` to line up with the sidebar head; `PageTitle` sits in the column below it.
- **Global nav is Workflows, Projects, Agents, Settings.** The spec's list also named workspace, environments and runs. The workspace switcher sits in the expanded sidebar's section head, environments live under Settings (which opens on them), and runs stay on the canvas.

Fixed at the end of Phase 3: `useAutoSave` marks a tab dirty on any edit whatever the autosave setting (it used to return before `markDirty` when autosave was off, so the status bar said "Saved" over unsaved work). Autosave off now only skips the debounced write; re-hydration bumps `hydrationVersion` into `resetSnapshotKey` so it is never an edit. Turning autosave back on lets the existing debounce write edits made while it was off.

Open follow-ups (from the Phase 3 reviews; none blocks Phase 5):

- [x] **Sidebar resize is lost.** Decided (owner, 2026-12-01): the sidebar stays fixed at 248px / 68px. No resize handle comes back.
- [x] **No "Saving…" / "Save failed" state** in the status bar. Done in slice S: `TabStore.setSaveState` + `trackSaveState` around `saveWorkflow`, display-only; failed > saving > dirty > saved.
- [x] **The footer is near-empty.** Done in slice K: the footer strip is gone; version/About moved into the sidebar footer and Settings › About.
- [x] **The tutorial library's column is narrow.** Done in slice I: 320px library at ≥1024px, 72ch lesson measure.
- [x] **The sidebar body unmounts on collapse.** Fixed in `2642cf21`. `Sidebar` itself stays mounted, but everything under `!collapsed` (`SidebarHeader`, the lists, `AgentsManager`) unmounts, so scroll position and those components' own state are lost on every collapse/expand and overlay open.
- [x] **The tutorial companion can cover the status bar and run-follow pill** at narrow widths. Fixed in `2642cf21` and `f8a0e7b3`.
- [x] **Toasts can cover the run-follow pill** (the offsets clear the bar only, by design; see `ToastOffsets`). Fixed in `f8a0e7b3`.
- [x] **`ContextMenu` Escape returns focus to `<body>`** instead of the row that opened it. Fixed in `2642cf21`.
- [x] **A Ctrl+B-opened overlay has no focus-return target**: no control opened it, so closing it has nowhere deliberate to send focus. Fixed in `2642cf21` and `d4145a50`.
- [ ] **Manual window testing on real operating systems.** Dragging, double-click maximise and snap layouts (Windows 11 hover on maximise), the traffic lights and native-controls insets, and drag regions inside scroll containers (page rows, tutorial heads) have only run under unit and Playwright tests. Check on real Windows, macOS and Linux builds before release.
- [ ] **ASCII field:** sweep travel/direction and sizing from the host's width are author choices; confirm with the owner. (The hard-coded font family is fixed: `AsciiField` reads `--font-mono` since `2642cf21`.)
- [x] **Dead tokens:** removed in `2642cf21` and `f8a0e7b3`, guarded by `dead-tokens.test.ts`. `--aw-header-height` (48px) in `base.css` has no reader since `MainHeader` went; `--aw-nav-collapsed` / `--aw-nav-expanded` mirror `SidebarWidths` but nothing reads them. Remove, or make the sidebar read them. The old list pane's widths are dead too: `--aw-sidebar-width` (`base.css`), `--width-sidebar-default` and `--max-width-sidebar` (`index.css`). (Slice K removed `--aw-footer-height` and `--height-footer`; the rest remain.)

### Phase 1b — themes ×7 + pre-paint ✅

Done in `e16f9780`, `405af8d8` and `3cfa0a65`. Default stays `system` (owner, §3).

- [x] Five `[data-interface-theme=…]` blocks in `base.css` after `.dark` (oled, mono, catppuccin-frappe, -macchiato, -mocha), same `--aw-*` names, `.dark` kept on. Dark's materials now read `--aw-shade-rgb` / `--aw-surface-float-rgb`, so a theme declares only a palette; dark and light compute to the same values as before (151 variables diffed). Contrast changes, lightness only: frappe accent `#ca9ee6`→`#dfc5f0`, frappe error `#e78284`→`#e88a8c`, macchiato accent `#c6a0f6`→`#cdacf7`; mocha `running` `#facc15` (its spec yellow is also its warning). Per-theme neutral `--aw-select`. Catppuccin: page = base, panels = mantle (as the spec maps it), floats = the overlay step (`405af8d8`; mantle made menus vanish into the sidebar, surface-0 fails 4.5:1).
- [x] daisyUI's `--color-*` follow the theme tokens on `:root[data-interface-theme]` (otherwise `checkbox-primary`, the JSON viewer and `*-warning` utilities showed dark's colours).
- [x] `ThemePreference` = `system | light | dark | oled | mono | catppuccin-*` (`shared/types/ThemeId.ts`, `shared/constants/themeIds.ts`); Canvas settings picker through `ButtonSelect`; sidebar footer `ThemeMenu` (a Headless UI RadioGroup of all eight in a popover). `AsciiField` watches `data-interface-theme`.
- [x] Pre-paint: an inline classic script in `app/index.html`, its sha256 in the CSP (`electron/web_security.ts`, no `unsafe-inline`); a test recomputes the hash and checks the script lists every theme id. `window_chrome.ts` mirrors each theme's ground, panel and ink (tied to `base.css` by a test); main stores the last resolved theme (`window.theme` in `app_settings`) and opens the next window in it.
- [x] `themeTokens.ts` resolves each theme's cascade; contrast, node-layer and status-hue sweeps run over every theme; a guard keeps floats above panels in every dark-family theme.

Left for Phase 4, now done: Monaco editors use the token-built theme in every
dark-family theme (`utils/monacoTheme.ts`, applied in `config/monaco.ts`; the
caret is the accent and the overview-ruler cursor is off). Inside a float,
`hover:bg-surface-overlay` no longer shows, since float = overlay in every
dark-family theme — those steps are `bg-surface-hover` now, guarded by
`styles/__tests__/float-hover.test.tsx`. The last item, an OS light/dark flip
while the app is closed under `system`, is fixed in `f8a0e7b3`.

### Phase 4 — pages + long tail ✅

Done in the commits listed under "What Phase 4 changed" in §4; the brief is
[`07-phase4-pages.md`](ui-rework/07-phase4-pages.md). Every slice landed:

- [x] Wait: shell bug fixes (`2642cf21`) and Monaco theming (`adbdfede`) committed.
- [x] Slice 0: primitives (`SettingRow`, `SwitchRow`, `RowList`/`ListRow`,
      `KeyValueList`, `Notice`, `FigureStrip`, `ActionMenu`), `FormField`
      labels its control, `ToggleSetting` → `SwitchRow`, `StatusBadge` role,
      shared run status, `Card`/`Panel`/`PageColumn`/`PageTitle`/`Input`.
- [x] A: Canvas, Background, Browser, Updates, Network settings; "MCP server".
- [x] B: MCP, Agents, Git accounts settings.
- [x] C: Environments + Secrets (delete confirm; Scope column and scope badges gone).
- [x] D: Version history.
- [x] E: Project page + run cards (`useProjectRun`).
- [x] G: Node modal shell, non-Monaco panels, output panels, JSON tree theme.
- [x] G2: Monaco-bearing node-modal panels (on the landed Monaco theme).
- [x] H: Right panel.
- [x] I: Tutorials (closes the "narrow library column" follow-up).
- [x] S: Status bar "Saving…" / "Save failed"; running is amber.
- [x] F: Run history + timeline (node names) + load run (after S).
- [x] K: Footer strip removed; version/About in the sidebar footer and Settings › About (after A).
- [x] J: Sidebar settings active state (after A and K).
- [x] Z: Delete `DetailField`/`DetailsPanel`/`ErrorBanner`; docs; review
      leftovers (float hover steps, Monaco HMR + XML + ruler cursor, the
      `dark:`-free focus rings, `ButtonSelect` loading, Ctrl+B on Settings,
      dead `useDarkMode`/`timelineBadgeStatus`, the copy sweep).

Deliberate deviations (author decisions, to confirm with the owner):

- **`JsonrpcBodyEditor`'s two booleans stay `SwitchRow bare`.** They sit inside
  the padded **Request body** card, not a `Card flush`; a non-bare row would add
  a second 16px inset and hover as an inner band. They keep their own
  `aria-label`s, so the accessible name is unchanged.
- **The `dark:` sweep is file-by-file, not exhaustive.** 1,567 → 809 in Phase 4 (1,916 before the rework). What
  remains lives in files Phase 4 did not own (the node canvas, which Phase 5
  restyles; the agent dock; the legacy OpenAPI/HAR/Postman/Curl import modals;
  a few shell pieces) or is an alpha step that really differs (`bg-primary/5
  dark:bg-primary/10`, `border-primary/20 dark:border-primary/30`). No codemod. The
  leftover slices then swept the rest to one production utility (see below).
- **A note on `--aw-primary-light`:** it still exists and still equals
  `--aw-primary` in all seven themes; the sweep removed the duplicate
  utilities, not the token (invariant 1 forbids renaming or deleting it).

Open follow-ups after Phase 4:

- [ ] **Manual window testing on real operating systems.** Dragging,
      double-click maximise, snap layouts (Windows 11 hover on maximise),
      traffic-light placement and drag regions inside scroll containers have
      only run under unit/Playwright tests. Check real Windows, macOS and Linux
      builds. Carried from Phase 3.
- [x] **The sidebar body unmounted on collapse** (scroll position and component
      state lost on every collapse/expand and overlay open). Fixed in
      `2642cf21`: it stays mounted, railed and inert.
- [x] **The tutorial companion could cover the status bar and run-follow pill**
      at narrow widths, and **toasts could cover the run-follow pill**. The
      companion floats above the status bar's band (`2642cf21`), and both
      reserve the run-follow pill's band from the 800px minimum up
      (`f8a0e7b3`).
- [x] **`ContextMenu` Escape returned focus to `<body>`**, and a Ctrl+B-opened
      overlay had no focus-return target. Both return focus to where it came
      from (`2642cf21`); the overlay is a real modal with restore-focus
      (`d4145a50`).
- [x] **With `system`, an OS light/dark flip while the app was closed** showed
      the old window colour until the renderer's first chrome update. Main
      stores the preference and asks `nativeTheme` on window creation
      (`f8a0e7b3`).
- [x] **Dead tokens and the ASCII field's hard-coded mono stack.** The dead
      `--aw-*` / `--width-*` tokens are gone (`2642cf21`, `f8a0e7b3`;
      `dead-tokens.test.ts` guards them), and `AsciiField` reads `--font-mono`
      (`2642cf21`).
- [x] **The remaining `dark:` utilities.** Swept in `29f2e746` (shell, palettes,
      atoms), `ffaf5478` (agents, git, merge), `f8a0e7b3` (tutorial companion,
      sidebar dock, node menu) and `446bd68f` (import, export, secrets).
      `grep -rc "dark:" app/src --include=*.ts --include=*.tsx` returns 11
      lines: one production utility — `Backdrop`'s `dark:bg-surface/80` scrim,
      kept because there is no scrim token yet — and ten non-utilities: test
      assertions/regexes in `theme-contrast`, `float-hover`, `themeTokens`,
      `sidebarRows`, `TabBar` and `Backdrop` tests, plus the `dark` theme label
      in `constants/interfaceThemes.ts`.
- [x] **The agent terminal's focus ring was the accent.** A live session
      focuses its terminal on open, so the ring was on screen almost all the
      time. It now draws `--aw-term-focus` (`#d6e4f0`, dark's `--aw-select`
      verbatim), keeping the width and inset offset (L6, `f1d7f114`). Not the
      theme's `--aw-select`: the terminal stays dark in every theme, and light's
      `#45484e` reads at about 2:1 on its ground.
- [x] **Clicking or right-click-adding an HTTP item made a GET node** whatever
      its method, and dragging a built-in item named the node "Http Request".
      Built-in HTTP items now carry `config: { method }`, the drag payload
      always carries the item's own label, and a test checks that a drop and a
      click give the same label and config for every built-in item (L6,
      `f1d7f114`).
- [x] **L7: node types are named in sentence case from one list.** The palette
      catalogue's wording wins: "SSE stream", "gRPC call", "Call workflow",
      "Frame", and "HTTP request" where the kind (not an HTTP method) is named.
      SSE and gRPC keep their casing. `constants/NodeKinds.ts` is the one source
      for the palette, the command registry, the node editor's title, the canvas
      node titles and the move warnings; a drop with no label is ignored
      (`defaultNodeLabel` deleted). The command palette reads "Add <kind>
      node" ("Add Call workflow node"). Tutorials, tests, e2e specs, the
      engine's user-visible messages and MCP prose, and the user docs under
      `docs/features`, `docs/reference` and `docs/guides` swept. L7
      (`2250ca81`).
- [x] **L7: `ProjectItem.tsx:94` painted every project icon `text-primary`.**
      The icon is neutral on every project row; the accent marks only the
      current location (One Voice Rule). L7 (`2250ca81`).
- [x] **L7: an unselected, keyboard-focused sidebar row** showed the action
      strip's hover tint on an otherwise plain row. `rowStyles.ts` gives the
      unselected row the wash on focus (the row is its own `group`), so the row
      and the strip match; the selected plate is unchanged. Pinned in
      `sidebarRows.test.tsx`. L7 (`2250ca81`); narrowed to `:focus-visible` in
      L8.
- [x] **L7: `GitAccountsNotice.tsx:20` rendered each problem as a raw warning
      `<p>`.** Each is a `Notice tone="warning"`; the copy is unchanged. L7
      (`2250ca81`).
- [x] **L7: `EnvironmentVariablesImportDialog` used raw `<li>` rows** because
      each row needs a `Toggle`. The dialog now uses `ListRow`, with the
      `Toggle` in its `actions` slot, which never fades on a row without
      `onSelect`. L7 (`2250ca81`).
- [x] **L8: the sidebar row's wash and action strip follow keyboard focus
      only** (owner decision). `rowStyles.ts` uses
      `has-[:focus-visible]:bg-surface-hover` on the row and
      `group-has-[:focus-visible]` on the strip, so a mouse click leaves the row
      plain once the pointer leaves; an open menu still pins both (the strip
      takes the row's `menuOpen`), and hover is unchanged. Tab reveals the
      strip and keeps it while an action button has focus. The selected row's
      strip follows the same rule; its plate does not change. Closing a menu
      or dialog with Escape returns focus as a keyboard focus, so the ring,
      wash and strip show then; closing one by mouse leaves the row plain.
      Pinned in
      `sidebarRows.test.tsx`, `SidebarRowActions.test.tsx` and
      `e2e/sidebar-row-actions.spec.ts`. L8.
- [x] **L8: title-case leftovers in the assertion editor.** "Add Assertion" and
      "Quick Add" are "Add assertion" and "Quick add"; the tutorial's "Quick
      Add" moved with them, and both old spellings joined the tutorials'
      forbidden list. The same sweep fixed "Create Workflow" → "Create
      workflow", "Delete Permanently" → "Delete permanently" (both
      confirmations), "Show Side Panel" → "Show side panel", the imported group
      title "Workflow Templates" → "Workflow templates", and the "My Workflow"
      placeholder → "My workflow". L8.
- [x] **The command palette reads "Add <kind> node"**, e.g. "Add Call
      workflow node"; the kind names come from `constants/NodeKinds.ts`.
      Landed in L7 (`2250ca81`); the owner kept the wording in L8, so no code
      changed for it.
- [ ] **L8: the node editor names the kind three times** — moved to round (d),
      slice N: [`09-round-d.md`](ui-rework/09-round-d.md) §6.4.
- [x] **L9: sentence-case labels in the node editor.** The HTTP auth picker
      reads "Bearer token", "Basic auth" and "API key" (the stored values
      `bearer`, `basic` and `apiKey` are unchanged), and the Merge strategy control reads "Wait for
      all", "Wait for any" and "First completes" (`all`, `any`, `first`
      unchanged). Tutorials, e2e and the tutorials' forbidden list moved with
      them, and the Phase 5 brief now marks its Merge copy item done. L9.
- [x] **L9: the sidebar action strip covered the row's focus ring.** The ring
      moved from the row button to the row's plate (`ROW_FOCUS_RING`), which
      paints above the strip. It is inset into the plate's edge, as `ListRow`'s
      is, so the nested list under a project does not clip it and it does not
      lie over the next row. The button drops its own outline, or the
      browser's default ring returns under the strip, and its scroll margin
      brings the whole plate into view when a row at the list's edge is
      tabbed to. All four edges show in every theme and state. Pinned in
      `e2e/sidebar-row-actions.spec.ts`. L9.
- [x] **L10: running prose quotes an option name.** The Merge tips and the
      delay-and-merge lesson read “Wait for all”, “Wait for any” and “First
      completes” in typographic quotes, matching the app's house style
      (`“Notify me” stays the default`), as do the lessons' “Conditional” and
      the HTTP lesson's auth types, and the Conditions card's empty state and
      tooltip; option names listed inside a sentence are quoted too. Headings
      and the options' own labels are unchanged. L10.
- [ ] **Revisit later (owner, brief §10.3)** — decided 2026-12-03 and moved to
      round (d): [`09-round-d.md`](ui-rework/09-round-d.md) (Appearance page and
      theme gallery, Runs tab replacing both run modals, right panel Settings
      tab removed). See "Round (d)" below.
- [x] **`ScrollableNodeTextArea` draws no focus ring** (unconditional
      `outline-hidden`); fixed in Phase 5 Slice 0 (`4a3d2bf5`): a
      keyboard-only ring on its well.

### Phase 5 — node layer ✅ (complete; push pending)

Done in the commits listed under "What Phase 5 changed" in §4; the brief is
[`08-phase5-nodes.md`](ui-rework/08-phase5-nodes.md). OpenMouse materials on
the nodes themselves (wells, lit slabs, DM Sans figures). Own visual baselines;
`DESIGN.md` §7 governs.

Phase 5 is complete: every slice and the Y fix batch landed, and the owner
signed off on 2026-12-02. It was pushed as `fb1e0662..a550cb05`. The
assertion-results follow-up is done (the node reads
`executionResult.assertions`); the follow-ups below stay open.

- [x] Slice 0: tokens, canvas CSS, `BaseNode`/`NodeRunStrip`/field wells,
      `NodeChip`, `SocketLabel`, `NodeHandle` labels, `OpenNodeEditorButton`
      appearances, guards.
- [x] Slice 0b: the review fixes from the foundation (⋯ wrapper, label side,
      rest-line fallback and figures).
- [x] A: HTTP node (+ `ExtractorForm`, `FileUploadSection`, `BeautifyButton`).
- [x] B: Assertion node (+ `AssertionEditor`, named Pass/Fail sockets).
- [x] C: Start/End, Delay, Merge, Call workflow; unused `nodes/index.ts` gone.
- [x] D: Browser (+ `BrowserScreenshot`), gRPC, SSE, WebSocket, both stream
      socket labels.
- [x] E: Note, frame, failure tile.
- [x] F: Edges, toolbar, run-follow pill, add-node stack, empty hint, minimap.
- [x] V: spec extended (three themes, second fixture, computed-style
      assertions); pending list empty; docs.
- [x] `dark:` in `components/nodes/` + `components/atoms/flow/` +
      `CustomEdge.tsx`: 112 → 0.
- [x] V: review sheets and **owner sign-off on the frames** (2026-12-02).
- [x] Y: the review leftovers collected in `08-phase5-nodes.md` §9.6b
      (Y1–Y5, `69568933`, `6d0912f9`, `cd8eb8c8`, `cd768c6e`, `073fa055`).
- [x] Full gate on a clean detached worktree at `073fa055`: every Phase 5
      code commit typechecked; at that commit `typecheck`, `lint` and
      `build:app` pass, `npm test` passes 492 files (6,509 tests, 3 skipped),
      and the full Playwright suite passes 91 (Y5 review).
- [x] Pushed (`fb1e0662..a550cb05`).
- [x] Follow-up: the run's assertion results reach the Assertion node
      (`executionResult.assertions`; `assertionStats` deleted).

Open follow-ups from Phase 5 (none blocks completion):

- **Catppuccin's running amber is shared, by design.** Each flavour's yellow
  is its warning hue, and running must never wear a warning's swatch.
- **The before/after harness emits `run.completed` where the app listens for
  `run.finished`.** The `.omo` harness is not shipped.
- **A dialog that closes straight into another hands focus to the first
  dialog's opener** — Headless UI's nested-close behaviour; it predates
  Phase 5.
- ~~**Wire the run's assertion results to the Assertion node.**~~ Done: it
  reads `executionResult.assertions`; `assertionStats` is deleted.

### Round (d) — Appearance, theme gallery, Runs tab, project move, node kind naming

The brief is [`09-round-d.md`](ui-rework/09-round-d.md). Owner decisions of
2026-12-03 (all as recommended), recorded there in §2. Decision 3 reverses
Phase 4 owner decision #5 (keep the run modals); decision 1 supersedes Phase 4
#8 (theme picker under Canvas). Both are marked in
[`07-phase4-pages.md`](ui-rework/07-phase4-pages.md) §10.1.

Order: wave 1 runs N, P, A1 and R1 in parallel; A2 after A1; R2 after P and
R1; R3 after R2 (brief §6.2). Questions Q1–Q5 are resolved as recommended
(brief §10). The R2-review follow-ups and the owner decisions of 2026-12-04
(run view stays put on a new live run; live-run empty copy) are done in the
polish slice.

- [x] N: the node editor names the kind once (title bar); the type bar keeps
      only kind facts and disappears without them; merge shows its option name.
      `ce5aedf6`, with `94d85e84` (facts follow the draft; Call workflow target
      name).
- [x] P: remove the right panel's Settings tab and `WorkflowSettingsPanel`
      (with `WorkflowContext`'s collection plumbing); "Move to project…" in the
      canvas ⋯ menu through the sidebar's `MoveToProjectDialog` and
      `workflows.attachToCollection`; fix `tutorials/organize.ts:136` and
      `docs/features/projects.md`. `5a14bb55`, with `60644ae2` (collections
      refresh signal) and `f1201f69` (sidebar project badge).
- [x] A1: Settings › Appearance route; the theme picker leaves Canvas.
      `64358958`.
- [x] A2: theme gallery (8 self-painting tiles, `RadioGroup`, ring outside the
      scoped preview, scope guard test). `8585b88e`.
- [x] R1: extract `useRunHistory`, `RunHistoryList`, `useRunRecord`,
      `RunTimeline` (no visible change). `a6bcc0ef`.
- [x] R2: Runs tab (list → run view; select = load onto the canvas; row →
      frame node; live updates; 280px). `4029f837`, with `c1f3db3e` (a
      dialog reopened while it closes is never empty).
- [x] R3: re-point toolbar, ⋯, command palette, Call workflow and project page
      to the Runs tab; delete `HistoryModal` and `RunTimelinePanel`; tutorials,
      docs and e2e. `1b65fbc0`.
- [x] Polish: run view stays put on a new live run; pending jumps wait for the
      in-progress check; "Waiting for the first node to finish…" on a live run
      with no results; sentence-case Call workflow badge in the node modal;
      dialog focus fallback when there is no `initialFocus`. **(this commit)**

### Website (W1–W3)

Repo: private `apiweave-website`, `apps/web` (Next.js 16 static export on Cloudflare Pages). Spec: [`03-website.md`](ui-rework/03-website.md) (OpenMouse site), [`05-apiweave-website-current.md`](ui-rework/05-apiweave-website-current.md) (ours at `origin/main` `a2a4b27`).

- [ ] **Start from a fresh branch/worktree off `origin/main`** — the original working checkout was on `feat/web-post-1.0` with untracked files; don't build on it.
- [ ] **W1 — doctrine + tokens:** rewrite `apps/web/DESIGN.md` ("Electric Trace" → new look), `app/globals.css` tokens, fonts (DM Sans + JetBrains Mono via `next/font` or `@fontsource`), and the guard scripts (`check-tokens.sh`, `check-contrast.mjs`).
- [ ] **W2 — chrome + home:** sticky nav (+ a real mobile menu, which OpenMouse lacks), 4-column footer; home on OpenMouse's section rhythm — hero + node-type carousel, protocol marquee, edge-bleed product shot, MCP band, CTA. Keep public URLs, the seven home section ids and FAQ JSON-LD (`seo.spec.ts`).
- [ ] **W3 — pages:** `/download` (OS-detected + CLI row), `/tour`, guides, `/compare/postman-flows`; optional new pages from `03` §10 (protocols & formats, toolbox). Pre-render everything.
- [ ] Update `e2e/quality.spec.ts` (`.trace-path`/`.glow-pulse` expectations), `seo.spec.ts`, FAQ/tour tests with each change.

### Video + stills (V) — after app Phases 2–3

Inventory and pipeline: `05-apiweave-website-current.md` §7–§8. 15 mp4 (48.6 MB), 15 posters, 8 stills, 11 tour thumbnails, tour VTT chapters/captions — all show the old UI.

- [ ] **The pipeline is not in git.** It lives in plain folders in the owner's local media workspace (`video/apiweave.app/generator`, `promo/reel` (Remotion), `shopflow-demo`, `qa-tools`; only `apiweave-capture` is a git worktree). **Copy that workspace to the new machine manually**, then put it under version control.
- [ ] Add one driver script (record → trim → Remotion render → web encode → validate); the final render→encode command was never scripted.
- [ ] Re-record against the ShopFlow demo at 2560×1440 in the new UI; keep posters, VTT chapters/captions, byte budgets and `lib/tour.ts` pinned sizes in sync.

## 7. Resuming on another machine

```bash
# App
git fetch origin
git switch Kaysharp42/UI-rework        # or: git worktree add ../UI-rework Kaysharp42/UI-rework
cd app && npm ci                       # or scripts/setup.ps1 / scripts/setup.sh
npm test && npm run typecheck && npm run lint && npm run build:app

# OpenMouse reference (read-only; never run its scripts) — outside the repo
git clone https://github.com/OpenMouse-Project/openmouse.git            ref/openmouse
git -C ref/openmouse checkout d81f493
git clone https://github.com/OpenMouse-Project/openmouse-landing-page.git ref/openmouse-landing-page
git -C ref/openmouse-landing-page checkout a28a8ea

# Website (when you reach W1)
git -C <apiweave-website> fetch origin
git -C <apiweave-website> worktree add ../apiweave-website-ui-rework -b ui-rework origin/main
```

In the reports, `<openmouse>`, `<openmouse-landing-page>`, `<apiweave-cloud>`
(the website repo, since renamed `apiweave-website`) and
`<media-workspace>` stand for those local checkouts/folders.

## 8. Research reports

| File | Model | Source commit | Contents |
|---|---|---|---|
| [`01-design-tokens.md`](ui-rework/01-design-tokens.md) | DeepSeek V4.1 Flash | openmouse `d81f493` | 13 themes side by side, type, spacing, radii, shadows, motion, breakpoints, states, token → Tailwind `@theme` mapping (§10), asset licences (§11) |
| [`02-app-shell-and-components.md`](ui-rework/02-app-shell-and-components.md) | GLM-5.3 | openmouse `d81f493` | IA, shell anatomy + wireframes, every primitive (props, DOM, states, ARIA), staged-changes model, microinteractions, a11y, i18n, translation table to APIWeave (§7) |
| [`03-website.md`](ui-rework/03-website.md) | Sonnet | openmouse-landing-page `a28a8ea` | Stack, site map, chrome, tokens, home section by section, ASCII field algorithm, every page, motion catalog, asset licences, APIWeave adaptation (§10) |
| [`04-apiweave-current-ui.md`](ui-rework/04-apiweave-current-ui.md) | Sonnet | apiweave `0e062390` | Our renderer before the rework: stack, tokens, screens, components, constraints, reskin size, UI tests |
| [`05-apiweave-website-current.md`](ui-rework/05-apiweave-website-current.md) | Sonnet | apiweave-website `a2a4b27` | Our website: stack, routes, tokens, home copy, components, full media inventory, video pipeline, tests that gate a redesign |
| [`06-core-feature-impact.md`](ui-rework/06-core-feature-impact.md) | GLM-5.3 | apiweave `0e062390` | Each adopted OpenMouse element vs core features: NONE/LOW/BREAKS, hazards with evidence, what not to adopt on the canvas, phase order |

Reports 01–04 and 06 describe the state **before** Phases 0–1; values they
quote for APIWeave (teal accent, Inter, warm paper) are the old ones. 01's
claims were spot-checked against source (sidebar 248/68, content 1160,
easing, durations, type scale, accent channels, theme count, fonts).
