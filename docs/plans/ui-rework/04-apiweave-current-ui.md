> Source: Kaysharp42/apiweave origin/main 0e062390 (2026-11-30) — this worktree is level with main.

# APIWeave — current UI (as of branch `Kaysharp42/UI-rework`, app v1.2.0)

Research-only document. Everything below was read from the repo at
``; paths are relative to the repo root
unless they start with `app/`. Counts were produced by grep/PowerShell over `app/src`
(non-test `.tsx` unless stated). Nothing tracked was modified.

Sources read first: `AGENTS.md`, `apiweave-context.md`, `DESIGN.md`, `PRODUCT.md`,
`app/DESIGN_SYSTEM.md`, `README.md`, `docs/reference/architecture.md`, `app/package.json`.

---

## 1. Renderer stack

| Concern | Choice | Where / notes |
|---|---|---|
| Shell | **Electron 44** (frameless, custom title bar), renderer served from `app://local/` (no HTTP server) | `app/electron/main.ts:342-363` — window 1280×800, **`minWidth: 800`, `minHeight: 560`**, `titleBarStyle: "hidden"` (+ `titleBarOverlay` on Win/Linux so the OS draws min/max/close), `"hiddenInset"` on macOS |
| UI lib | **React 19.3**, StrictMode | `app/src/main.tsx` |
| Language | **TypeScript 6**, strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), no `any`, no `.js` under `src` | `app/tsconfig.json` |
| Bundler | **Vite 8.3** (+ `@vitejs/plugin-react` 6, `vite-plugin-checker` in dev), manual vendor chunks | `app/vite.config.js`, `app/shared/bundling/renderer_chunks.ts` |
| CSS | **Tailwind CSS 4.3** via `@tailwindcss/postcss`; CSS-first config (`@theme inline` in `app/src/index.css`, **no `tailwind.config.js`**); `@import "tailwindcss" source(none)` + explicit `@source` | `app/src/index.css`, `app/postcss.config.js` |
| Component CSS lib | **daisyUI 5.7** with `themes:false` and an **allowlist** `include: rootcolor, svg, rootscrollgutter, properties, scrollbar, rootscrolllock, navbar, label, select, checkbox, toggle, loading, collapse` | `app/src/index.css` lines ~40-60. Two custom themes `apiweave` (light, default) and `apiweave-dark` via `@plugin "daisyui/theme"` |
| Headless UI | **@headlessui/react 2.2** — used: `Dialog, DialogPanel, DialogBackdrop, Transition(+Child), Combobox, Menu(+Button/Items/Item/Separator), Popover(+Button/Panel)` in 21 files | Modal, CommandPalette, menus, popovers |
| Floating UI | `@floating-ui/react` 0.27 — only the `Tooltip` atom | `components/atoms/Tooltip.tsx` |
| Icons | **lucide-react** (`^1.66.0`), mandatory ("no emoji"), imported in **161 files** | no other icon set |
| Fonts | `@fontsource/inter` (300–800) + `@fontsource/jetbrains-mono` (400–600), bundled, imported in `main.tsx` (no third-party font request) | |
| Canvas | **@xyflow/react 12.12** (React Flow), `@dagrejs/dagre` for auto-layout, `d3-zoom/selection` | `components/WorkflowCanvas.tsx` (2,498 lines), `CustomEdge.tsx`, `RunMiniMap.tsx` |
| Split panes | **allotment 1.20** — 3 users: `MainLayout`, `WorkspaceCanvasPane`, `NodeModalShell` | `import "allotment/dist/style.css"` |
| Terminal | **xterm.js 6** (`@xterm/xterm`, `addon-fit`, `addon-webgl`) fed over a `MessagePort` from the PTY utility process | `components/organisms/AgentTerminal.tsx`, `styles/agent-terminal.css` |
| Code/JSON editors | `monaco-editor` 0.57 + `@monaco-editor/react` (lazy), `json-edit-react` 2 (JSON tree) | `node-modal/lazyMonaco.ts`, `molecules/ResponseInspector.tsx`, `JsonTreeActions.tsx` |
| Toasts | **sonner 2** (`Toaster` wrapped in `atoms/Toast.tsx`; `toast.*` called from 45 files) | |
| Routing | **react-router 7**, `HashRouter` (file/app protocol friendly) | `app/src/App.tsx` |
| State | **zustand 5** (20 stores in `src/stores/`) + React contexts (`WorkflowContext` = canvas source of truth, `WorkspaceContext`, `AgentSessionsContext`, `UpdateStatusContext`, `PaletteContext`, `AppContext` = theme/autosave, `CanvasSurfaceContext`) | |
| Tests | vitest 5 + Testing Library + jsdom; Playwright (`e2e/`, with `@axe-core/playwright`) | see §8 |
| Lint | ESLint 9 w/ custom `no-restricted-syntax` rules (see §5) | `app/eslint.config.cjs` |
| i18n | none (strings inline) | |

Other renderer-adjacent deps worth knowing: `quickjs-emscripten-core` (script sandbox, main process), `playwright-core`
(browser-step nodes), `@modelcontextprotocol/sdk` (MCP bridge). None affect the UI skin.

---

## 2. Current design system

### 2.1 Where it is defined (3 places that must stay in sync)

1. **`app/src/styles/base.css` (391 lines)** — the *source of truth for values*. `--aw-*` custom properties.
   Light set on `:root, [data-theme="apiweave"]`; dark set on `.dark, [data-theme="apiweave-dark"]`. Also global resets, scrollbar styling.
2. **`app/src/index.css` (872 lines)** — imports base/node-motion/agent-terminal CSS, declares the Tailwind `@theme inline` block mapping
   `--aw-*` → Tailwind colours/widths/radii/shadows/animations, declares the two daisyUI theme blocks, `@custom-variant dark`, the
   `.desktop-shell` height hacks, and ~65 lines of React Flow / Allotment / Monaco overrides.
3. **`DESIGN.md`** (root) — human spec with front-matter tokens (Google Stitch DESIGN.md format); `app/DESIGN_SYSTEM.md` = component inventory + "redesign contract".

**The daisyUI theme blocks are a hand-maintained hex mirror** of base.css (daisy's theme block can't read channel vars) — a reskin must change both.

### 2.2 How theming works

- `useThemePreference` (`hooks/useThemePreference.ts`): preference `system | light | dark` stored in localStorage (`themePreference`), default `system`, resolved against `prefers-color-scheme`.
- `App.tsx` effect toggles **both** `class="dark"` on `<html>` (Tailwind `dark:` variant, via `@custom-variant dark (&:where(.dark, .dark *))`) **and** `data-theme="apiweave" | "apiweave-dark"` (daisyUI + the `--aw-*` var flip). It also calls `desktop.applyChrome({dark, dimmed})` so main repaints the native window-controls overlay / window background (`electron/window_chrome.ts`; the dialog `Backdrop` atom dims the overlay too — the colour constants are duplicated in `atoms/Backdrop.tsx` and `electron/window_chrome.ts`).
- Theme toggle button lives in `MainHeader` (Sun/Moon) and in Settings → Canvas.
- **Key structural observation:** colours are *CSS-variable-driven*. `bg-surface-dark-raised` etc. are aliases to the *same* `--aw-surface-raised-rgb` var (see `@theme inline` — `--color-surface-dark: rgb(var(--aw-surface-rgb))`), so the vast majority of `dark:*` utilities (1,916 occurrences in 226 files) are redundant with the var flip. A token-level reskin works without touching them; a "clean-up" pass could delete them.

### 2.3 Palette (all hex values live ONLY in `base.css`, `index.css`, `agent-terminal.css`; `design-tokens.test.ts` forbids hex in components)

Light = "warm paper + ink-teal"; dark = zinc.

| Token | Light | Dark |
|---|---|---|
| `--aw-tint-rgb` (ink) | `58 48 38` (#3a3026) | `250 250 250` |
| border = tint @ `--aw-a-border` 0.10 | hairline | hairline |
| text-secondary = tint @ 0.78 / 0.65 | | |
| text-muted = tint @ 0.60 / 0.45 | | |
| `surface` (page) | #fbf8f3 | #09090b |
| `surface-raised` (cards, panels, nav, header) | #fdfbf7 | #18181b |
| `surface-overlay` (hover/popovers) | #f3efe7 | #27272a |
| `surface-sunken` (canvas backdrop) | #f5f1ea | #09090b |
| `primary` / `-light` / `-hover` / `on-primary` | #0d5c6e / #0f766e / #0b4a59 / #fff | #2dd4bf / #2dd4bf / #5eead4 / #0b3d49 |
| `primary-dark` (fixed deep teal, light-surface only) | #0b3d49 | (not theme-aware) |
| status success / error / warning / running / info | #15803d / #b91c1c / #b45309 / #a16207 / #1d4ed8 | #4ade80 / #f87171 / #fbbf24 / #facc15 / #3b82f6 |
| HTTP methods get/post/put/patch/delete/head/options | #15803d #1d4ed8 #b45309 #6d28d9 #b91c1c #0f766e #6d28d9 | #4ade80 #60a5fa #fbbf24 #a78bfa #f87171 #2dd4bf #a78bfa |
| branch edge / label | #6d28d9 / #4c1d95 | #a78bfa / #e9d5ff |

Tailwind colour names exposed: `primary, primary-light, primary-dark, primary-hover, on-primary, surface(-raised|-overlay|-sunken|-dark|-dark-raised|-dark-overlay), border(-dark|-default|-focus), text-primary|secondary|muted(-dark), status-*, method-*`. Note the odd naming: `text-text-primary`, `bg-surface-dark-raised` (duplicated `-dark` aliases kept for the redundant `dark:` classes).

### 2.4 Typography

- `font-sans` Inter; `font-display` Inter (aliased); `font-mono` JetBrains Mono (code, JSON, URLs, footer).
- Four-step proportional scale with an **11px floor**: `text-2xs` 11/15, `text-xs` 12/16, `text-sm` 14/21, `text-base` 16/22. Arbitrary `text-[Npx]` is an ESLint error. Weights 400/500/600 (nav brand uses 800: `font-extrabold`, page H1 in settings uses `text-3xl font-bold`).
- Fluid `clamp()` only for Display/Headline and the 404 hero.

### 2.5 Radii, spacing, elevation, motion

- **Chrome radius is "Swiss/sharp" but NOT tokenised in Tailwind.** `--aw-radius-sm/md/lg/xl = 0/2px/4px/8px` exist only for raw CSS; markup uses Tailwind's stock `rounded-xs` (2px), `rounded-sm`, `rounded-md`, … (401 `rounded*` usages). `rounded-xs` is the dominant chrome radius (Modal, header buttons, toolbar, toast).
- **Node radius family** (canvas only, wired to Tailwind): `rounded-node` 14px, `-node-tile` 8, `-node-ctl` 8, `-node-chip` 6, `-node-rail` 9999. Rule: never used outside `components/nodes/` + `components/atoms/flow/`.
- Spacing: Tailwind 4px scale; named sizes `h-header` 48px, `h-footer` 32px, `w-nav-collapsed` 44px, `w-nav-expanded` 146px, `w-sidebar-default` 380px (sidebar now actually 236px list + rail), `max-w-sidebar` 600px, `w-node-compact` 200px, `max-w-node` 320px.
- Elevation: flat-by-default, hairline borders; tokens `shadow-raised (none)`, `-overlay`, `-modal`, `-popover`, `-node`, `-node-hover`, `-node-selected`, `-node-raised`, and `shadow-glow-{running,error,warning,success,select}` (canvas state only).
- Focus: `focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)`; ESLint bans `focus:ring-*`.
- Motion: `--aw-transition-fast/normal/slow` 150/300/500ms ease-in-out for chrome; node layer uses `--aw-ease-{out,in,standard,travel}` and `--aw-dur-{instant,fast,normal,settle,edge-fill}`; keyframes in `styles/node-motion.css` (breathe, settle, rail-sweep, edge-fill, strip-enter). `--aw-dur-edge-fill` is **written at runtime** by `useRunChoreography`. All loops gated by `prefers-reduced-motion`.
- Terminal: separate `--aw-term-*` family in `styles/agent-terminal.css` (always-dark 16-colour ANSI palette, brand-teal cursor) — deliberately theme-independent.

### 2.6 Design philosophy (DESIGN.md / PRODUCT.md) — what a new look would be *replacing*

"The API Craftsman": Swiss-minimal, flat, hairline borders not shadows, ≤10% accent usage ("One Voice Rule"), no gradients/glassmorphism/hero-metrics/side-stripe borders, near-zero chrome radius, glow/motion only as a state signal on the node layer ("The Living Run"), WCAG 2.1 AA baseline with contrast guard tests. Register: `product` (not brand).

---

## 3. Screen inventory

### 3.1 Routes (`app/src/App.tsx`, `HashRouter`)

| Route | Element | Notes |
|---|---|---|
| `/` | redirect → `/app` | |
| `/app` | `DefaultWorkspaceRedirect` (spinner / error) | resolves last workspace or creates "Personal" |
| `/:workspaceSlug/workflows[/:workflowId]` (also `/:orgSlug/:workspaceSlug/workflows[/:id]`) | `CanvasRoute` = `null` — **the canvas is not a route element**; `MainLayout` keeps one `Workspace` mounted for the whole session and hides it with `display:none` when a page covers it |
| `/:ws/tutorials[/:lessonId]` (+ org variants) | `pages/TutorialPage.tsx` over canvas (`WorkspacePageRoute navState="workflows"`) | lesson library + lesson view + companion |
| `/:org/:ws/settings/environments` | `pages/WorkspaceEnvironmentsPage.tsx` | |
| `/:org/:ws/settings/secrets` | `pages/WorkspaceSecretsPage.tsx` | |
| `/:org/:ws/settings/version-history` | `pages/WorkspaceVersionHistoryPage.tsx` | git history/remotes |
| `/:org/:ws/settings/:section` | `pages/AppSettingsPage.tsx` → lazy panel per section: `agents, background, browser, canvas, git-accounts, mcp-server, network, updates` (meta in `constants/appSettingsSections.ts`; panel width `max-w-2xl/3xl/4xl`; H1 `text-3xl`) | |
| `/:org/:ws/projects/:projectId` | `pages/WorkspaceProjectPage.tsx` (project runner: `ProjectRunPanel`) | |
| `/*` | `pages/NotFoundPage.tsx` | outside the shell (uses `TitleBar`) |

Pages render inside `WorkspacePageRoute` = `absolute inset-0 z-10 bg-surface` over the canvas, with Suspense spinner. Settings/tutorial/page chunks are lazy.

### 3.2 App shell composition

`main.tsx` → `<div h-screen flex-col> <TitleBar/> <ErrorBoundary><UpdateStatusProvider><App/></…></ErrorBoundary> <UnsavedChangesDialog/> </div>`.
`App` → `AppContext` → `PaletteProvider` → `HashRouter` + `<Toast/>`.
`AppShellRoutes` → `<MainLayout>` + `AgentWorkspaceRepositoryPrompt` + `MissingRunInputsDialog`.

`MainLayout` (`components/layout/MainLayout.tsx`): skip-link, `<header><MainHeader/></header>`, `HorizontalDivider`, `UpdateBanner`, content row, divider, `<footer><MainFooter/></footer>`, `AboutDialog`, lazy `TutorialCompanionHost`. Content row = **`CompactShell`** (< `max-width:767.98px`) or **`DesktopSplit`** (Allotment) — *exactly one mounted*, chosen in JS via `useMediaQuery`.

### 3.3 Wireframe — desktop (≥768px; default window 1280×800)

```
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│ MainHeader (48px, h-header, drag region; this IS the window chrome)                        │
│ [logo] APIWeave                                   [GitSync][📖 Tutorials][☾ Theme][Git acct]│▒▒ native min/max/close overlay
├────────────────────────────────────────────────────────────────────────────────────────────┤  (reserved, WINDOW_CONTROLS_INSET)
│ UpdateBanner (renders only when an update is pending/downloaded)                           │
├────┬──────────────┬──────────────────┬──────────────────────────────────────┬──────────────┤
│Rail│ Sidebar      │ AgentDock        │ <main id="main-content">             │ Right Panel  │
│44/ │ (236px list, │ (Allotment pane, │ ┌ TabBar (36px, workflow tabs,       │ (Allotment,  │
│146 │ <aside>)     │  280–900, pref   │ │  dirty dot, ctx menu, scroll btns) │  320px, min  │
│px  │ SidebarHeader│  420; collapsed  │ ├────────────────────────────────────┤  280; toggled│
│    │  (breadcrumb,│  via `visible`   │ │ ReactFlow canvas (sunken bg, dot   │  by canvas   │
│Wor-│  search,     │  when no session │ │ grid)                              │  "Show panel"│
│kfl │  actions)    │  — NEVER removed │ │ ┌ CanvasToolbar (floating top) ──┐ │  button)     │
│Pro-│ ─────────────│  from tree)      │ │ │Save│undo redo group│…│Env▾│Agent│ │ │              │
│jec │ WorkflowList │ ┌ DockHeader ──┐ │ │ │Record│Run ▾ / Cancel           │ │ │ PanelTabs:   │
│Age-│  rows w/ env │ │agent·status· │ │ │ └────────────────────────────────┘ │ │ Variables    │
│nts │  badges, ctx │ │stop ✕ cwd…   │ │ │  nodes (BaseNode slabs, 14px radius│ │ Functions    │
│Set-│  menus       │ ├──────────────┤ │ │  glow on run), edges w/ midpoint   │ │ Settings     │
│tin │ or ProjectLst│ │ xterm.js     │ │ │  +/× affordances                   │ │ (Panel +     │
│gs  │ or AgentsMgr │ │ (always-dark)│ │ │                       RunMiniMap  │ │  lazy bodies)│
│    │ or Settings- │ ├──────────────┤ │ │  RunFollowPill, RunTimelinePanel   │ │              │
│[‹] │ Content      │ │ Resume footer│ │ │  bottom-center ControlButtons      │ │              │
│    │              │ └──────────────┘ │ │  bottom-right: [Show panel][+ Add  │ │              │
│    │              │                  │ │  node ▸ NodePalette popover]       │ │              │
│    │              │                  │ └────────────────────────────────────┘ │              │
│    │              │                  │ (when no tab open: WorkspaceEmptyState │              │
│    │              │                  │  launch screen: logo, recents, CTAs)   │              │
├────┴──────────────┴──────────────────┴──────────────────────────────────────┴──────────────┤
│ MainFooter (32px, mono 12px): [v1.2.0 → About]        run status ● label (aria-live)       │
└────────────────────────────────────────────────────────────────────────────────────────────┘
        Toasts (sonner): bottom-right, offset bottom 40 / right clear of canvas action stack, 300px wide
```

Pane sizing (`DesktopSplit`): pane 1 = rail (44 collapsed / 146 expanded) + 236 list; `Ctrl+B` hides the list only; the rail stays. `proportionalLayout={false}`; canvas pane is `LayoutPriority.High` (absorbs deltas). The Allotment is `key`ed on collapse/list state to force re-layout (Allotment reads `preferredSize` only on mount).

### 3.4 Wireframe — narrow (<768px; only reachable in browser/e2e — desktop clamps `minWidth: 800`)

```
┌──────────────────────────────────────────┐
│ MainHeader: [☰ toggles drawer] logo  …   │  (☰ visible `md:hidden`; brand text `hidden sm:block`)
├────┬─────────────────────────────────────┤
│Rail│ <main> TabBar + canvas (full width) │
│44px│                                     │
│icon│  ┌ drawer (fixed, z-50, w-72,        │
│only│  │ left-11, top-12, bottom-8)        │  Sidebar as left drawer + scrim (bg-text-primary/30)
│    │  └──────────────────────────         │  Esc closes (CompactShell-only listener)
│    │  or Agent drawer (fixed, z-40,       │  Agent takes the SAME left drawer slot,
│    │  w-[min(22rem,100vw-3.5rem)])        │  beside, not over, the rail
├────┴─────────────────────────────────────┤
│ MainFooter                               │
└──────────────────────────────────────────┘
```

Canvas toolbar collapses density (`data-density`, overflow menu `CanvasToolbarOverflowMenu`) based on measured width (`useElementWidth`).

### 3.5 Panels / views mounted in the shell

| Area | File(s) | Purpose |
|---|---|---|
| Title bar (fallback) | `layout/TitleBar.tsx` | brand + drag region when `MainHeader` isn't mounted (404/failed-load); steps aside via `WindowChromeStore.headerOwnsChrome` |
| Header | `layout/MainHeader.tsx`, `GitSyncControl.tsx`, `GitAccountsMenu.tsx` | brand, git sync status/actions, tutorials link, theme toggle, accounts menu. Uses daisyUI `navbar`, `navbar-start/center/end` |
| Left rail | `layout/AppNavBar.tsx`, `constants/AppNavBar.ts` | 4 sections: Workflows (Home icon), Projects (LayoutGrid), Agents (Bot), Settings (Settings; update-available dot). Active item: left 2px bar + `bg-primary/10`. Collapse chevron at bottom. Uses `Transition` from Headless UI |
| Sidebar | `layout/Sidebar.tsx` (535 lines) + `layout/sidebar/*` (`WorkflowList`, `ProjectList`, `WorkflowItem`, `ProjectItem`, `SettingsContent`, row context menus/actions/dialogs…) + `SidebarHeader.tsx`, `organisms/OrgWorkspaceSwitcher.tsx` | per-section content: workflow list, project list (expandable), `components/AgentsManager.tsx`, or settings list (`SettingsContent`: Workspace: Projects/Environments/Secrets/Version history; App: the 8 `APP_SETTINGS_SECTIONS`) |
| Agent dock | `organisms/AgentDock.tsx` (+ `AgentTerminal`, `AgentSessionStatusBadge`, `AgentLaunchButton`/`AgentLaunchMenu`) | the embedded coding-agent terminal column |
| Workspace | `layout/Workspace.tsx`, `WorkspaceCanvasPane.tsx`, `WorkspaceDialogs.tsx`, `organisms/TabBar.tsx`, `molecules/WorkspaceEmptyState.tsx` | tabs + canvas + right panel + launch screen |
| Canvas | `components/WorkflowCanvas.tsx`, `CustomEdge.tsx`, `RunMiniMap.tsx`, `organisms/CanvasToolbar*.tsx` (15 files), `AddNodesPanel.tsx` → `organisms/NodePalette*.tsx`, `organisms/RunTimelinePanel.tsx`, `molecules/RunFollowPill.tsx`, `atoms/CanvasTip.tsx`, `atoms/EmptyCanvasHint.tsx`, `organisms/CanvasNodeContextMenu.tsx`, `molecules/ContextMenu.tsx` | |
| Right panel | `VariablesPanel.tsx`, `DynamicFunctionsHelper.tsx`, `WorkflowSettingsPanel.tsx` (lazy; tabs `variables / dynamic("Functions") / settings`) | |
| Footer | `layout/MainFooter.tsx`, `hooks/useFooterStatus.ts` | version pill → About; run-phase status dot |
| Update banner | `organisms/UpdateBanner.tsx`, `UpdateStatusContext` | |
| Tutorial companion | `TutorialCompanion.tsx`, `TutorialCompanionHost.tsx` (lazy, mounted every session, paints only during a lesson; can make `<main>` content inert on compact) | |

### 3.6 Node types (React Flow) — `components/nodes/` (14 files) + `atoms/flow/`

`StartNode`, `EndNode`, `HTTPRequestNode` (681 lines; also SSE/WebSocket/gRPC variants: `SseNode`, `WebsocketNode`, `GrpcNode` via `TerminalNode`), `BrowserNode`(+`BrowserNodeBody`), `AssertionNode` (547), `DelayNode`, `MergeNode`, `CallWorkflowNode` (400), `GroupNode`, `NoteNode`. All wrapped by `withNodeBoundary` (`atoms/flow/NodeBoundary.tsx`). Shell: `atoms/flow/BaseNode.tsx` (456 lines: header 28px icon tile + title + type chip + one 16px status glyph, 3px top "kind" cap, run strip `NodeRunStrip`, glow + `animate-node-breathe` layer), `NodeHandle`, `StreamOutputHandle`, `NodeField`, `NodeSelectField`, `nodeControlClasses.ts`. Edges: `CustomEdge.tsx` (bezier, state from source node, travelling dot via CSS `offset-path`, midpoint `+`/`×`).

### 3.7 Modals / dialogs / overlays

All built on `molecules/Modal.tsx` (Headless UI `Dialog` + `Backdrop` atom; sizes `sm=max-w-md, md=2xl, lg=4xl, xl=6xl, fullscreen=95vw`; `rounded-xs`, `shadow-modal`, 5-unit padded header/footer) or on `SlidePanel`/direct `Dialog`:

- **Node modal** (the big editor): `components/NodeModal.tsx` (668) + `components/node-modal/*` (28 files: `NodeModalShell` w/ Allotment request|response split, `NodeModalTitleBar`, `HTTPRequestConfigPanel` 1,310 lines, `GrpcConfigPanel`, `BrowserConfigPanel`, `AssertionConfigPanel`, `MergeConfigPanel`, `WorkflowCallConfigPanel`, `Sse/Websocket/Delay…ConfigPanel`, OAuth2/JWT/Digest/AwsSigV4 auth fields, `NodeOutputPanel`, `HttpRequestOutputPanel`, `ResponseInspector` (1,031 lines)…). Sticky request bar uses `backdrop-blur-sm` (one glass use).
- **Command palette** `organisms/CommandPalette.tsx` (Headless `Combobox` in `Dialog`; ⌘/Ctrl+K; commands from `commands/registry.ts` + workflow/node search).
- Keyboard shortcuts help `organisms/KeyboardShortcutsHelp.tsx` (`?`), About `organisms/AboutDialog.tsx`, Unsaved changes `UnsavedChangesDialog`, Missing run inputs `MissingRunInputsDialog`, Agent workspace repo prompt `AgentWorkspaceRepositoryPrompt`.
- Workspace/git: `CreateWorkspaceModal`, `OpenWorkspaceFromGitModal`, `GitSignInDialog`, `GitCommitDialog`, `GitBranchDialog`, `CreateRepositoryDialog`, `MoveToWorkspaceDialog`, `MoveToProjectDialog`, `DuplicateItemDialog`, `VersionHistoryDialog`, `HistoryModal` (run history), `LoadRunDialog`, `MakeStepVariableDialog`, `EnvironmentVariablesImportDialog`, `WorkflowExportImport`, `CollectionManager` (827, project create/edit), `CollectionExportImport` (890), `WorkflowJsonEditor` (1,022, Monaco), import flows (`CurlImport`, `HARImport`, `OpenAPIImport`, `PostmanImportPanel`, `ImportToNodesPanel`), generic `ConfirmDialog`, `PromptDialog`.
- Popovers/menus: `ContextMenu`, `NodeStepMenu`, `SaveVariablePopover`, `TemplateAutocomplete`, `CanvasToolbarRunMenu`, `AgentLaunchMenu`, `PanelTips*` (on-demand tips sheet).
- Toasts: sonner.

### 3.8 Settings screens (all under `AppSettingsPage` + 3 workspace pages)

`AgentsSettingsPanel` (786), `BackgroundSettingsPanel`, `BrowserSettingsPanel`, `CanvasSettingsPanel` (theme/autosave/drag/zoom/snap), `GitAccountsSettingsPanel`, `McpSetupPanel` ("Connect your agents" w/ 6 clients — `AgentConnectionsPanel`), `NetworkSettingsPanel`, `UpdateSettingsPanel`; workspace: Environments (`EnvironmentForm`, `ScopedEnvironmentList`), Secrets (`SecretsPanel`, `ScopedSecretList`), Version history (`VersionHistoryPanel`, 557). Page header = icon + `text-3xl` H1 + `text-xs` subtitle, `border-b`, body `max-w-*` column.

---

## 4. Component inventory

Directory structure (`app/src/components/`): **atoms 31 · molecules 69 · organisms 86 · layout 25 · node-modal 28 · nodes 14 · top-level 33 = 286 non-test `.tsx`** (253 in the atomic folders + 33 top-level feature components such as `WorkflowCanvas`, `NodeModal`, `VariablesPanel`). Barrels: `atoms/index.ts`, `molecules/index.ts`, `organisms/index.ts`, `layout/index.ts`.
Types: **552 files in `app/src/types/`, one type per file**, barrel `types/index.ts`.

Usage = number of non-test files that render `<Component`, and total JSX usages (so a reskin's blast radius):

### 4.1 Atoms (`components/atoms/`)

| Component | Props (from `src/types/*Props.ts`) | Variants | Files / usages |
|---|---|---|---|
| **Button** (178 lines; variant×intent matrix of Tailwind strings) | extends `ButtonHTMLAttributes`; `variant: primary\|secondary\|ghost\|outline\|neutral`, `intent: default\|muted\|success\|error\|warning\|info`, `size: xs\|sm\|md\|lg`, `loading`, `disabled`, `fullWidth`, `icon`. Soft-disabled helper (`softDisabled.ts`) | 5×6×4 | **144 / 329** (most used) |
| **IconButton** | `tooltip`, `size xs-lg`, `variant ghost\|primary\|secondary\|outline\|error\|warning\|success\|info` | | 43 / 77 |
| **Input** | `label,error,helperText,size xs-lg,id` + input attrs | | 71 / 145 |
| **TextArea** | `label,error,helperText,size,autoResize` | | 20 / 25 |
| **Select** | plain `SelectHTMLAttributes` (daisy `select` class) | | 28 / 35 |
| **Badge** | `variant default\|primary\|secondary\|success\|error\|warning\|info\|ghost\|outline`, `size xs-lg` | | 26 / 54 |
| **Toggle** | `label,checked,variant,size` (daisy `toggle`) | | 15 / 33 |
| **IconSwitch** | icon toggle | | 1 / 2 |
| **Spinner** | `type spinner\|dots\|ring\|ball\|bars\|infinity` (daisy `loading`), `size`, `color` | | 26 / 28 |
| **Skeleton** | `variant text\|circle\|rect,width,height,count` | | 1 / 3 |
| **Divider / HorizontalDivider** | `direction,text` | | 1 + (layout) |
| **Tooltip** (Floating UI) | `content,placement,delay,disabled` | | 15 / 20 |
| **Backdrop** | dialog veil; registers in `WindowChromeStore` to dim native window controls | | 6 / 6 |
| **Kbd** | | | 9 / 9 |
| **Toast** | sonner wrapper | | 1 / 1 (App) |
| Others | `CanvasTip`, `EmptyCanvasHint`, `EnvironmentScopeBadge`, `HighlightedText`, `ProjectOptions` | | |
| Flow atoms (`atoms/flow/`) | `BaseNode, NodeBoundary, NodeField, NodeSelectField, NodeHandle, NodeRunStrip, OpenNodeEditorButton, ScrollableNodeTextArea, StreamOutputHandle, TerminalNode, nodeControlClasses.ts` | | canvas only |

### 4.2 Molecules (`components/molecules/`, 69)

| Component | Props | Files / usages |
|---|---|---|
| **FormField** | `label, hint, error, required, className, children` | 44 / 199 |
| **Card** | `title, icon, headerActions, collapsible, defaultExpanded, className` | 26 / 84 |
| **Modal** | `isOpen,onClose,title,size sm-fullscreen,footer,headerExtra,showClose,scrollable,initialFocus` | 34 / 35 |
| **EmptyState** | `icon,title,description,action` | 24 / 32 |
| **ConfirmDialog** | `open,onClose,onConfirm,title,message,confirmLabel,cancelLabel,intent error\|warning\|info,secondaryLabel/onSecondary,children` | 14 / 19 |
| **PromptDialog** | `title,message,placeholder,submitLabel` | 6 / 10 |
| **ToggleSetting**, **CheckboxOption** | labelled settings rows | 8 / 14, 8 / 10 |
| **PanelTabs** | `tabs: {key,icon,label}[], activeTab, onTabChange` | 6 / 6 (also node-modal vertical tabs) |
| **Panel** | `title, icon, collapsible, defaultExpanded, headerActions, footer` | 4 / 4 |
| **StatusBadge** | `status idle\|running\|success\|error\|warning\|info\|skipped, label, size` — the single status renderer | 6 / 10 |
| **DetailField / DetailsPanel** | | 4 / 17 |
| **KeyValueEditor** | `pairs,onChange,keyPlaceholder,valuePlaceholder,readOnly` | 4 / 12 |
| **ContextMenu** | `x,y,label,items,onClose` | 3 / 3 |
| **SearchInput** | `value,onChange,placeholder,size` | 3 / 3 |
| **ErrorBanner / ErrorBoundary** | | 2 / 2 |
| **SlidePanel** | `open,onClose,title,side left\|right,size` | **0 usages** (dead) |
| Domain molecules | 3-way merge UI (`Merge*` ×11), git (`GitAccount*`, `GitAvatar`, `GitCli*`, `GitRemoteAccountSelect`, `GitSyncKindIcon`), `ResponseInspector` (1,031), `AssertionRulesEditor`, `BrowserLocatorEditor`, `TemplateAutocomplete`, `PanelTips`, `WorkspaceEmptyState`, `Tutorial*`, `FileDropZone`, `NodeStep*`, `SaveVariablePopover`, etc. | |

### 4.3 Organisms (86), layout (25), node-modal (28), nodes (14)

See §3 for the roles. Notable organism families: `CanvasToolbar*` (15), `Agent*` (dock, terminal, launch, settings, connections), `Git*` (12), `Merge*` (view/body/header/footer/pane), `*SettingsPanel` (8), `Update*`, `Workspace*`/`Create*`/`Move*` dialogs.

### 4.4 Rule vs reality

The "never use raw HTML with Tailwind when a component exists" rule is enforced by convention only (no lint rule). In practice:
- **252 of 300 non-test `.tsx` files contain raw `<div|span|button|input|…className=…>`** (≈1,928 such elements).
- **69 raw `<button>` in 54 files**, 31 raw `<input>`, 6 raw `<select>`, 5 raw `<textarea>` bypass the atoms (e.g. `MainHeader`'s theme toggle, `MainFooter` version pill, `AddNodesPanel` buttons, `Modal`'s own close button, `AppNavBar` items, `SettingItem` rows, `TabBar` tab buttons).
- All state-colour / dark-mode classes are repeated literally per component (Button alone has 4 large per-intent maps).

---

## 5. Hard constraints a redesign must respect

From `AGENTS.md`, `apiweave-context.md`, `app/DESIGN_SYSTEM.md` ("Forbidden Patterns"), `DESIGN.md`:

**Frontend / state**
1. **`WorkflowContext` (`src/contexts/WorkflowContext.tsx`) is the single source of truth for canvas state** (nodes, edges, variables, settings, extractors). No bypass, no local state shadowing workflow state, no mutation of ReactFlow internals.
2. **Auto-save**: 700ms debounced (`useAutoSave`) over IPC; the only manual paths are the toolbar **Save** button and `Ctrl+S` (flush). **No other Save/Apply buttons.**
3. **TypeScript strict, `.ts/.tsx` only, no `any`; ONE type per file under `src/types/`, re-exported from `index.ts`** (a component's private non-exported `Props` may stay local until reused). Naming conventions table (PascalCase components, `*Props`, `use*` hooks, `*Store`).
4. **Atomic design layering** (atoms → molecules → organisms → layout → pages); atoms have no business logic. DRY: use `Button/IconButton/Panel/FormField/Card/PanelTabs/EmptyState/StatusBadge` instead of duplicating patterns; extract any pattern used ≥2 times.
5. **Styling**: Tailwind utilities only (no CSS-in-JS); colours **only via tokens** (`bg-primary`, `text-text-secondary`, `border-border`, …) — hex in components is a failing test (`design-tokens.test.ts`); `dark:` prefix for dark mode (no separate dark files); transitions via `--aw-transition-*`; **ESLint rejects arbitrary `text-[Npx]` and `focus:ring-*`**; 11px type floor; `font-sans/display/mono` only (no inline font-family); Lucide only, **no emoji icons**.
6. **Keyboard shortcuts** only through `useKeyboardShortcuts` (one document `keydown` listener) — no raw `addEventListener('keydown')` in components (except the CompactShell Esc handler which exists today); shortcut table in `constants/keyboardShortcuts.ts` (⌘/Ctrl: N new, S save, R/F5 run, K palette, B sidebar, J ?, W close tab, Z/Shift+Z/Y undo/redo, C/V/D copy/paste/dup, G group, arrows, `?` help).
7. **Accessibility baseline WCAG 2.1 AA**: contrast guard tests recompute every token pair (`theme-contrast.test.ts`, `node-layer-contrast.test.ts`); ≥3:1 for non-text UI; 2px visible `focus-visible` rings in both themes; **status never by colour alone nor motion alone** (glyph + label + border); `prefers-reduced-motion` gates all loops; landmarks (`role="toolbar"`, `<main id="main-content">` + skip link, `aria-label="Sidebar"`, `"Main navigation"`, `"Agent terminal"`); axe tests run at 1440×900.
8. **No landing-page patterns in the app shell** (no hero, scroll-jacking, parallax), no gradient text, no decorative glassmorphism, no side-stripe borders >1px (except the node's 3px top "kind" cap), no hero-metric/identical-card-grid templates, ≤10% accent usage, status-only saturation. *(These are APIWeave-specific doctrine, not technical constraints — the owner can amend DESIGN.md/PRODUCT.md, but tests like `status-hue.test.ts`, contrast tests and the node-layer rules encode some of it.)*
9. **Running status must stay off the success hue** (amber vs green) — `status-hue.test.ts` guards it.
10. Node layer exception: glow/motion only on non-idle/selected nodes; only `transform`, `opacity`, `box-shadow` on a dedicated layer animate; `rounded-node*` only inside `components/nodes/` and `atoms/flow/`; edge travel dot is a `<circle>` with `offset-path` (not `stroke-dashoffset`); `--aw-dur-edge-fill` is runtime-written by `useRunChoreography` (never hardcode in JS).

**Layout / mounting invariants (breaking these loses user data or kills the terminal)**
11. **Canvas must stay mounted across navigation.** `MainLayout` mounts one `Workspace` for the session and hides it with `display:none` (not `visibility`, because React Flow forces `visibility:visible` on nodes). Page routes cover it with an `absolute inset-0` opaque surface (`WorkspacePageRoute`) and call `CanvasSurfaceContext.setCovered`. Unmounting it discards unsaved node/edge edits and viewport.
12. **Exactly one shell branch is mounted** (`CompactShell` XOR `DesktopSplit`), chosen **in JS** with `useMediaQuery("(max-width: 767.98px)")` — never both in the DOM toggled by `hidden md:flex`.
13. **Agent panel single-mount rule**: the xterm output `MessagePort` has exactly **one** holder; render one terminal per session. Because of (12), never CSS-hide a second copy. In `DesktopSplit` the agent `Allotment.Pane` is **always mounted and collapsed with `visible={openSessionId !== null}`** — adding/removing it shifts pane indices and remounts the canvas subtree (guarded by `DesktopSplit.test.tsx`). `preferredSize` must be `0` while closed. Dock keys `AgentTerminal` on `sessionId:startedAt`.
14. Agent `status` (process fact) ≠ `activity` (busy/idle, from the PTY host, in-memory only as `busySessionIds`); spinners must be driven by activity, not status. Session metadata (`sessionRef`, `title`) is written past the terminal-status guard.
15. Allotment reads `preferredSize` only on mount → `DesktopSplit` is `key`ed on rail-collapse/list-visibility; `proportionalLayout={false}`, canvas pane `LayoutPriority.High`.
16. One scroll region per side panel (sidebar, right panel); reference content behind `PanelTipsButton` → `PanelTipsSheet`, not permanent footers. Panels need a `min-h-0 flex-1` slot.
17. **Window chrome**: header is the drag region (`dragStyle` / `noDragStyle` on each control, `WINDOW_CONTROLS_INSET` padding on right; macOS traffic-light left padding via `[data-platform="darwin"] .aw-window-chrome`); native controls come from `titleBarOverlay` and are coloured by main (`electron/window_chrome.ts`); `Backdrop` colour/opacity are duplicated there (80% #09090b dark / 40% #3a3026 light) — change both. `.desktop-shell` reserves 3rem from `h-screen`/`min-h-screen`. Toasts are bottom-right (top is the drag region).
18. Window `minWidth: 800` → responsive verification widths in the contract: 375 / 768 / 1024 / 1440 (compact layout only reachable in browser/e2e).

**Desktop-side (don't touch in a UI reskin, but constrain it)**
19. Renderer only talks IPC (`utils/apiweaveClient`), preload worlds `__APIWEAVE_IPC__/_DESKTOP__/_MCP__/_UPDATES__/_AGENTS__/_OAUTH__/_NETWORK__/_GIT__`; no secrets in exports/UI reads (secrets shown as names/metadata only; write-only fields — `task10-secret-write-only.test.ts` scans sources).
20. Native addons N-API only; `node-pty` Windows conout worker needs `asarUnpack`; renderer built into `dist/renderer` served by `app://` CSP (**no remote fonts/scripts** — new design must self-host fonts and assets).
21. Commits: conventional commits; never stage `docs/.scratch/` (it is git-ignored: `.gitignore:46`).
22. Post-phase checklist: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build:app` (from `app/`), plus `graphify update .`.
23. Repo guidance also says: **do not preserve backward compatibility** (remove obsolete paths, no compat layers), simplest implementation, lean on existing deps (before adding packages).

---

## 6. Rough size of a reskin

| Metric | Count |
|---|---|
| Non-test `.tsx` under `app/src` | **300** (286 in `components/`, 7 in `pages/`, `App.tsx`, `main.tsx`, contexts…) |
| Non-test component files by layer | atoms 31 · molecules 69 · organisms 86 · layout 25 (+8 `sidebar/` sub-files incl.) · node-modal 28 · nodes 14 · top-level 33 |
| Test files in `src` + `e2e` | **250** (238 in `src`, 12 Playwright specs) |
| `.ts` files total (incl. tests, types) | 894; `.tsx` total 423 |
| Files with ≥1 raw `<tag className=…>` | **252 / 300** (~1,928 elements); 278 files use `className` at all |
| Raw `<button>`/`<input>`/`<select>`/`<textarea>` (bypassing atoms) | 69 (54 files) / 31 / 6 / 5 |
| `dark:` utility occurrences | **1,916** in 226 files (mostly redundant with var flip) |
| Files using token utilities `bg-/text-/border-(surface\|text\|border\|primary\|status\|method)` | 237 |
| `--aw-*` var references inside TSX | 695 |
| Arbitrary-value classes (`-[…]` / `-(…)`) | 112 |
| `rounded*` usages | 401 (stock Tailwind scale, **not** bound to `--aw-radius-*`) |
| `shadow-*` usages | 54 |
| Hex literals in TSX | **0** (enforced) |
| daisyUI class usages in markup | **very low**: `navbar*` 4 lines (MainHeader), `label` 9, `select` ~10 (Select atom + a few), `checkbox` 2, `toggle` via Toggle atom, `loading` 3 (Spinner), `collapse` 4 (`NodePaletteSection`), `kbd` 3, `alert` 3. No `btn`/`badge`/`modal` daisy classes at all. daisy is nearly vestigial; removing it is a small job (+ remove the two theme blocks) |
| CSS files | **4**: `index.css` 872, `styles/base.css` 391, `styles/node-motion.css` 153, `styles/agent-terminal.css` 103 (+ `allotment/dist/style.css`, `@fontsource/*`, React Flow's stylesheet) |
| Lucide icon importers | 161 files |

**Interpretation for planning**
- **Token-level reskin (cheap, ~4 CSS files):** palette, fonts, radii (bind `--radius-*` in `@theme` — currently stock), shadows, focus ring, daisy theme mirror. Because `dark:` aliases point to the same vars, colour/theme flips will propagate to most of the 237 token-using files without edits.
- **Component-level reskin (medium, ~25 files):** `Button` (178 lines, 4 intent maps), `IconButton`, `Input/TextArea/Select/Toggle/Badge`, `Modal`, `Panel/Card/FormField/EmptyState/StatusBadge/PanelTabs`, `Tooltip`, `Toast`, `ContextMenu`, `Backdrop`. These cover most visible chrome.
- **Layout re-composition (medium-large, ~10 files):** `MainLayout`, `MainHeader`, `TitleBar`, `AppNavBar`, `Sidebar`/`SidebarHeader`/sidebar rows, `MainFooter`, `Workspace`, `TabBar`, `AgentDock`, `CanvasToolbar*`. Constrained by §5.11–5.18.
- **Long tail (large):** ~250 files with raw `div/button className` markup (organisms, node-modal panels, settings panels, merge UI) hard-code radius/borders/spacing; a different visual language (e.g. different density, radius, nav structure) means touching most of them, partially mechanical (class sweeps) with `sed`-style codemods for `rounded-xs`, `border border-border dark:border-border-dark`, etc. Largest files: `HTTPRequestConfigPanel` 1,310, `ResponseInspector` 1,031, `WorkflowJsonEditor` 1,022, `CollectionExportImport` 890, `CollectionManager` 827, `AgentsSettingsPanel` 786, `ImportToNodesPanel` 770, `HTTPRequestNode` 681, `NodeModal` 668, `WorkflowCanvas` 2,498.
- **Canvas/node layer (separate track):** `BaseNode`, node components, `CustomEdge`, `node-motion.css`, React Flow overrides in `index.css`. Highly encoded doctrine + tests (§8); decide up front whether OpenMouse's look extends to nodes.

---

## 7. Website

**No website exists in this repository.** Findings:

- Searched the whole tree (excluding `node_modules`, `.git`, build output) for static-site configs: no `docusaurus.config*`, `astro.config*`, `.vitepress`, `mkdocs.yml`, `_config.yml`, `CNAME`, `next.config*`, `nuxt.config*`, `gatsby-config*`, `book.toml`, `netlify.toml`, `vercel.json`, `wrangler.toml`, `.nojekyll`.
- `.github/workflows/`: `dependency-majors.yml`, `desktop-release.yml`, `desktop-smoke.yml`, `fallow.yml`, `quality.yml`, `update-rollout.yml` — **no GitHub Pages / `deploy-pages` / `gh-pages` workflow**; nothing publishes a site.
- `docs/` is plain Markdown (`getting-started/ features/ guides/ reference/ plans/ README.md` + markdownlint config), browsed on GitHub; no site generator.
- `README.md` links only to GitHub (`github.com/Kaysharp42/apiweave`, releases, `docs/README.md`); **no custom domain** and no `github.io` URL. `app/package.json` `homepage` = the GitHub repo.
- The only HTML in the repo is `app/index.html` (Electron renderer entry) and two CLI browser-step test fixtures (`app/core/cli/__fixtures__/web/{home,login}.html`).
- **The marketing site lives in a separate repository, `apiweave-cloud`** (not present here):
  - `docs/plans/1.0-release-checklist.md:215-227`: "The marketing site lives in the separate `apiweave-cloud` repository. The `chore/1.0-site` branch prepares it for this release." Mentions `apps/web/lib/release.ts` (flag `DESKTOP_BUILDS_CODE_SIGNED`), a hero + download page that read the latest GitHub release (`1.0.0`), a tutorial screenshot, and copy about macOS 13+, glibc 2.34+, the "eight-chapter tutorial" and CLI install.
  - `docs/plans/git-sync-plan.md:11,33,673`: decision **D10 — "`apiweave-cloud` becomes a static export (Next `output: "export"`) on GitHub Pages or Cloudflare Pages"**; the Go API/Postgres/Zitadel/Caddy server retired; references the site's landing page ("Cloud section, FAQ, how-it-works, docs and guides"), its own design rules ("redesign plan §17 and `apps/web/DESIGN.md`" — i.e. the site has its own `DESIGN.md` under `apps/web/`) and a monorepo layout (`apps/web`).
  - `CHANGELOG.md:~1475`: the in-app "marketing landing page" and `/login` route were deleted from the desktop renderer when it went local-first.
- Related tooling that *is* referenced from this repo but not tracked here: `app/package.json` scripts `capture:media / capture:demo / capture:encode / capture:validate` point at `app/tools/marketing-capture/` (Playwright-driven screenshot/video capture for marketing); that directory is **absent from this checkout** (`git ls-files app/tools` → 0 files).

**Implication:** redesigning "the website" means working in the `apiweave-cloud` repo (Next.js static export, `apps/web`). It must be obtained separately; nothing in this repo can be edited for it.

---

## 8. Existing tests that assert on UI structure / classes (would break on a reskin)

Totals: **250** test files in `app/src` + `app/e2e` (238 renderer unit + 12 Playwright). **No snapshot files** exist (`*.snap` / `__snapshots__` → none; `NodeModal.snapshot.test.tsx` is a behavioural "snapshot" of structure, not Jest snapshots). Most tests query by role/label/text (resilient); the brittle ones are those below.

**A. Direct class / style / DOM assertions** (grep counts of `toHaveClass|classList|.className|getComputedStyle|toHaveStyle|querySelector(class)`)

| File | hits |
|---|---|
| `src/components/layout/sidebar/__tests__/sidebarRows.test.tsx` | 17 |
| `src/components/layout/sidebar/__tests__/SidebarRowActions.test.tsx` | 10 |
| `src/components/organisms/__tests__/CanvasToolbar.test.tsx` | 9 |
| `src/components/atoms/atoms.test.tsx` (Button/Badge/Toggle/Spinner classes) | 8 |
| `src/components/__tests__/node-chrome.test.tsx` | 6 |
| `src/components/layout/WindowChrome.test.tsx` | 5 |
| `src/components/atoms/flow/BaseNode.test.tsx` | 5 (+4 CSS-text reads) |
| `src/components/atoms/flow/ScrollableNodeTextArea.test.tsx` | 5 |
| `src/components/organisms/__tests__/TabBar.test.tsx` | 5 |
| `src/components/molecules/GitAvatar.test.tsx` | 5 |
| `src/components/molecules/molecules.test.tsx` | 4 |
| `src/components/__tests__/AgentsManager.test.tsx` | 4 |
| `src/components/layout/GitSyncControl.test.tsx` | 4 |
| `src/components/layout/__tests__/MainLayout.test.tsx` | 3 |
| `src/components/atoms/EmptyCanvasHint.test.tsx` | 3 |
| `src/components/layout/MainFooter.test.tsx` | 2 |
| `AgentsSettingsPanel`, `OrgWorkspaceSwitcher`, `HistoryModal`, `TutorialCompanionHost` tests | 1 each |
| `e2e/node-canvas-visual.spec.ts` | 3 (visual) |
| `e2e/canvas-groups.spec.ts`, `e2e/node-modal.spec.ts` | 1 each |

**B. Tests that read CSS / TSX source text (token & doctrine guards)** — these *intentionally* fail when the design language changes and must be rewritten/retired alongside it:

- `src/components/__tests__/design-tokens.test.ts` — no hex in component `.tsx`; asserts every atom file exists/is exported from `atoms/index.ts` (renaming/removing an atom breaks it).
- `src/styles/__tests__/theme-contrast.test.ts` — computes every text/surface pair in both themes **from `base.css`**; fails if new palette misses AA.
- `src/components/__tests__/node-layer-contrast.test.ts` — node-layer contrast floors.
- `src/components/__tests__/status-hue.test.ts` — `status-running` must not be a success hue.
- `src/components/__tests__/edge-motion.test.ts` (6 reads) — edge travel/`offset-path`/duration-token invariants.
- `src/components/atoms/flow/BaseNode.test.tsx` — reads CSS for glow/motion tokens.
- `src/styles/__tests__/index-css.test.ts` — `@import` ordering in `index.css` (must precede other statements).
- `src/components/__tests__/WorkflowCanvas.invariants.test.ts` (reads `WorkflowCanvas.tsx` text), `src/components/NodeModal.test.ts` (12 source reads).
- Not design-related but scan sources and break if code is moved: `src/__tests__/task10-secret-write-only.test.ts` (13), `task11-import-export-scoped.test.tsx`, `no-legacy-urls.test.ts`, `no-http-api.test.ts`, `task7-canvas-run-polling.test.ts`, `WorkspaceEnvironmentsPage` tests.
- ESLint (`app/eslint.config.cjs`) `no-restricted-syntax` selectors (arbitrary `text-[Npx]`, `focus:ring`) run as part of `npm run lint`.

**C. Structural tests tied to the layout invariants (will need updating if shell composition changes, but should *keep passing semantically*)**: `layout/__tests__/MainLayout.test.tsx`, `DesktopSplit.test.tsx` (canvas must not remount when the agent pane opens), `layout/WindowChrome.test.tsx`, `contexts/WorkflowContext.test.tsx`, `hooks/useCanvasKeyboardShortcuts.test.tsx`, `organisms/__tests__/*` (TabBar, CanvasToolbar), `pages/*Settings*` tests, `TutorialCompanion*` tests.

**D. Playwright (`app/e2e/`, runs against the Vite renderer with an injected IPC bridge; screenshots to `.omo/evidence/`)**: `accessibility.spec.ts` (axe, WCAG tags, 1440×900), `desktop-smoke.spec.ts`, `node-modal.spec.ts` (includes a 768px viewport sidebar-crush regression), `node-canvas-visual.spec.ts`, `canvas-groups`, `canvas-undo`, `sidebar-row-actions`, `settings-pages`, `template-autocomplete`, `tutorial`, `git-sync-merge`, `git-sync-status`. These depend on aria roles/labels (`Main navigation`, `Sidebar`, `Open workflows`, `Workflow actions`, `Agent terminal`, `Toggle sidebar`…) and some visual layout — **keep those accessible names stable** to keep e2e green.

---

## Appendix — quick file map for the migration

```
app/index.html                       renderer entry (theme-color #09090b)
app/src/main.tsx                     fonts, TitleBar, ErrorBoundary, UnsavedChangesDialog
app/src/App.tsx                      routes, theme effect (dark class + data-theme), applyChrome
app/src/index.css                    Tailwind @theme, daisyUI themes (hex mirror), RF/Allotment/Monaco overrides
app/src/styles/{base,node-motion,agent-terminal}.css
app/src/components/layout/MainLayout.tsx   CompactShell / DesktopSplit (Allotment), mounting invariants
app/src/components/layout/{TitleBar,MainHeader,AppNavBar,Sidebar,SidebarHeader,MainFooter,Workspace,WorkspaceCanvasPane}.tsx
app/src/components/organisms/{AgentDock,AgentTerminal,CanvasToolbar*,CommandPalette,TabBar,NodePalette*,...}.tsx
app/src/components/atoms/{Button,IconButton,Input,Badge,Toggle,Tooltip,Backdrop,Toast,...}.tsx
app/src/components/molecules/{Modal,Panel,Card,FormField,EmptyState,StatusBadge,PanelTabs,ContextMenu,...}.tsx
app/src/components/atoms/flow/BaseNode.tsx + components/nodes/*   node layer
app/src/constants/{AppNavBar,appSettingsSections,keyboardShortcuts,CanvasChrome}.ts
app/electron/{main.ts,window_chrome.ts,pty_host.ts}   window chrome colours, frameless config
DESIGN.md · PRODUCT.md · app/DESIGN_SYSTEM.md · AGENTS.md · apiweave-context.md   doctrine to amend
```
