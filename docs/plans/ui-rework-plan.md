# UI rework plan — the OpenMouse look for APIWeave (app + website + videos)

> **Branch:** `Kaysharp42/UI-rework` (app). Website work happens in the private
> `apiweave-cloud` repo, on a fresh branch off its `origin/main`.
> **Last updated:** 2026-12-01, end of Phase 2.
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
| 6 | Website = `apiweave-cloud/apps/web`. Scope: full rework **plus a video rework** (all videos and stills re-shot in the new UI). |
| 7 | **No top bar, 1:1.** `MainHeader` goes away: drag region → top of the sidebar; native window controls float in the corner with content insets; Save/Run → canvas-local toolbar; global nav → sidebar. Autosave/Save/Ctrl+S behaviour unchanged — only the button moves. Needs testing on Windows, macOS, Linux. |
| 8 | **Neutral selection, green = passed.** Green is the chrome accent. On the canvas, selection/focus/handles/connection line use a neutral ink (`--aw-select`); green only ever means "passed". |
| 9 | Website notes may live in this public repo with local paths scrubbed. |

Open decisions (ask the owner when you reach them):

- **Logo.** The APIWeave logo image is still teal and no longer matches the palette. Recolour, or keep as brand mark?
- **Default theme.** Currently "system" (follows the OS). OpenMouse defaults to dark. Change the default to dark in Phase 1b?
- **Node layer (Phase 5).** Whether to bring OpenMouse materials onto the nodes themselves is a separate decision.

## 4. Status

| Phase | What | State |
|---|---|---|
| R | Research: OpenMouse app + website, APIWeave app + website, impact analysis | ✅ done — reports 01–06 |
| 0 | Doctrine: `DESIGN.md`, `PRODUCT.md`, `app/DESIGN_SYSTEM.md`, `apiweave-context.md`, guard tests | ✅ done |
| 1 | Tokens + fonts (values only, no component edits) | ✅ done |
| 1b | Themes ×7 + pre-paint theme init | ⏭ next-but-one (can run before or after Phase 3) |
| 2 | Core primitives (~25 components) + 13px type scale | ✅ done |
| 3 | Shell: 248/68 sidebar, no top bar, floating status bar, toasts, ASCII field | ⏭ **next** |
| 4 | Pages + long tail (settings, run views, node inspector cards, `dark:`/`rounded*` sweep) | ☐ |
| 5 | Optional: node layer materials (owner decision) | ☐ |
| W1–W3 | Website rework | ☐ |
| V | Video + stills rework | ☐ (after app Phases 2–3) |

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

## 5. Invariants & hazards (do not break)

Full evidence with `file:line`: [`06-core-feature-impact.md`](ui-rework/06-core-feature-impact.md) §2.

1. **Never rename an `--aw-*` token.** ~800 references in TSX/CSS read them by name (canvas edges, nodes, minimap, xterm palette). Change values only.
2. **Canvas stays mounted across navigation** (`MainLayout.tsx` cover mechanism), or unsaved edits are lost.
3. **Exactly one shell branch is mounted** (chosen in JS via `useMediaQuery`, not CSS `hidden`).
4. **Agent terminal: one `MessagePort`, one holder.** Agent pane stays mounted and is collapsed with `visible`; `AgentTerminal` keyed on `sessionId:startedAt`.
5. **xterm reads `--aw-term-*` live** from CSS (`AgentTerminal.tsx`). Keep names and the always-dark policy.
6. **Edge motion is runtime-clocked**: `useRunChoreography` writes `--aw-dur-edge-fill`. Don't "harmonise" node motion tokens.
7. **Floating bar is display-only.** Save model = 700ms autosave + Save + Ctrl+S, nothing else.
8. **No accent on the canvas.** Anything new on the canvas reads `--aw-primary` (which is the selection ink there) or a status token — never a hard-coded accent. Tokens composed at `:root` must name `--aw-select` directly.
9. **Removing `MainHeader` removes the window's drag region and the native-controls strip** (`MainHeader.tsx`, `window_chrome.ts` `TITLE_BAR_HEIGHT`, `utils/windowDragStyles.ts`, `.desktop-shell` height rules in `index.css`). Phase 3 must relocate all of it.
10. **`minWidth: 800`** (`electron/main.ts`) vs a 248px sidebar: auto-collapse to the 68px rail at narrow widths.
11. **Keyboard shortcuts go through the one registry**; new components don't add raw listeners.
12. **`.dark` stays on for every non-light theme** — 1,916 `dark:` utilities, sonner and `applyChrome` key off it.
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

### Phase 1b — themes ×7 + pre-paint

- [ ] Add `[data-interface-theme="oled|mono|catppuccin-frappe|catppuccin-macchiato|catppuccin-mocha"]` blocks to `base.css` that re-declare the same `--aw-*` names (values: `01-design-tokens.md` theme tables). Check each against the contrast floors (adjust accents the way light's was adjusted).
- [ ] Theme preference: extend `ThemePreference` (`system | light | dark | oled | mono | catppuccin-*`), `useThemePreference.ts`, the Canvas settings UI. `.dark` stays on for every non-light theme.
- [ ] Pre-paint: a tiny inline script in `app/index.html` that reads the stored preference and sets the class/attribute before first paint (no flash). Mirror native chrome colours per theme in `window_chrome.ts`.
- [ ] Extend `themeTokens.ts` + `theme-contrast.test.ts` to sweep every theme.
- [ ] Owner decision: default theme dark vs system.

### Phase 3 — shell

Spec: `02` §2 (shell anatomy, wireframes), `06` §2.1–2.4, 2.11, 2.14, §3.

- [ ] Sidebar 248px / 68px rail (persisted), global nav + workflow list; active item = lit plate + accent icon; auto-rail below the narrow breakpoint and at the 800px minimum window width.
- [ ] Remove `MainHeader`: drag region in the sidebar header (and empty top strip of the main column), native controls floating with insets (Windows `titleBarOverlay`, macOS traffic lights), `.desktop-shell` height rules, `TITLE_BAR_HEIGHT`. Test dragging, double-click maximise, snap layouts on all three OSes.
- [ ] Save/Run and the environment selector → canvas-local toolbar (the existing toolbar band).
- [ ] Floating status bar (bottom-centre, display-only: run state + save state).
- [ ] Toasts bottom-right (sonner position + the drag-region fix in `index.css` becomes unnecessary — remove it if so).
- [ ] Page routes centred at 1160px; canvas full-bleed.
- [ ] ASCII glow field behind page routes only (never inside ReactFlow), clean-room from the algorithm in `03-website.md` §5; off under reduced motion.
- [ ] Help launcher (44px round button) — optional, owner to confirm.
- [ ] Keep invariants 2–4, 9, 10. Update `WindowChrome.test.tsx`, `MainLayout.test.tsx`, `DesktopSplit.test.tsx`, e2e aria names.

### Phase 4 — pages + long tail

- [ ] Settings pages → OpenMouse settings layout (cards with switch rows).
- [ ] Node modal / inspector panels → cards; run history and run views.
- [ ] Sweep redundant `dark:` utilities (1,916) and ad-hoc `rounded*` (401) file by file as touched — no big-bang codemod.

### Phase 5 — node layer (optional, owner decision)

OpenMouse materials on the nodes themselves (wells, lit slabs, DM Sans figures). Own visual baselines; `DESIGN.md` §7 governs.

### Website (W1–W3)

Repo: private `apiweave-cloud`, `apps/web` (Next.js 16 static export on Cloudflare Pages). Spec: [`03-website.md`](ui-rework/03-website.md) (OpenMouse site), [`05-apiweave-website-current.md`](ui-rework/05-apiweave-website-current.md) (ours at `origin/main` `a2a4b27`).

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
git -C <apiweave-cloud> fetch origin
git -C <apiweave-cloud> worktree add ../apiweave-cloud-ui-rework -b ui-rework origin/main
```

In the reports, `<openmouse>`, `<openmouse-landing-page>`, `<apiweave-cloud>` and
`<media-workspace>` stand for those local checkouts/folders.

## 8. Research reports

| File | Model | Source commit | Contents |
|---|---|---|---|
| [`01-design-tokens.md`](ui-rework/01-design-tokens.md) | DeepSeek V4.1 Flash | openmouse `d81f493` | 13 themes side by side, type, spacing, radii, shadows, motion, breakpoints, states, token → Tailwind `@theme` mapping (§10), asset licences (§11) |
| [`02-app-shell-and-components.md`](ui-rework/02-app-shell-and-components.md) | GLM-5.3 | openmouse `d81f493` | IA, shell anatomy + wireframes, every primitive (props, DOM, states, ARIA), staged-changes model, microinteractions, a11y, i18n, translation table to APIWeave (§7) |
| [`03-website.md`](ui-rework/03-website.md) | Sonnet | openmouse-landing-page `a28a8ea` | Stack, site map, chrome, tokens, home section by section, ASCII field algorithm, every page, motion catalog, asset licences, APIWeave adaptation (§10) |
| [`04-apiweave-current-ui.md`](ui-rework/04-apiweave-current-ui.md) | Sonnet | apiweave `0e062390` | Our renderer before the rework: stack, tokens, screens, components, constraints, reskin size, UI tests |
| [`05-apiweave-website-current.md`](ui-rework/05-apiweave-website-current.md) | Sonnet | apiweave-cloud `a2a4b27` | Our website: stack, routes, tokens, home copy, components, full media inventory, video pipeline, tests that gate a redesign |
| [`06-core-feature-impact.md`](ui-rework/06-core-feature-impact.md) | GLM-5.3 | apiweave `0e062390` | Each adopted OpenMouse element vs core features: NONE/LOW/BREAKS, hazards with evidence, what not to adopt on the canvas, phase order |

Reports 01–04 and 06 describe the state **before** Phases 0–1; values they
quote for APIWeave (teal accent, Inter, warm paper) are the old ones. 01's
claims were spot-checked against source (sidebar 248/68, content 1160,
easing, durations, type scale, accent channels, theme count, fonts).
