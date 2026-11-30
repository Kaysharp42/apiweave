> Source: OpenMouse-Project/openmouse main d81f493 (2026-11-26).

# OpenMouse control panel — app shell, layout, component primitives, interaction patterns

Reference: `openmouse` v2.0.0 (React API on Preact, TypeScript, Vite, AGPL-3.0-or-later), cloned at
`<openmouse>`
(hereafter "the repo"; all paths below are relative to the repo root).

Scope: everything needed to reproduce the *experience* of the OpenMouse control panel 1:1 in another React
app (an Electron desktop app with a ReactFlow canvas). Design-token *values* (colors, fonts) are covered by
the companion token doc — this file references token **names only** (`--accent`, `--surface-1`, `--t-fast` …).
Structural metrics (column widths, control heights, radii, paddings, durations) are reproduced explicitly
because they *are* the layout; they all live in `src/styles/tokens.css` and are asserted by
`src/styles/visual-contract.test.ts` + `visual-contract.json`.

Sources read for this doc: `DESIGN.md`, `AGENTS.md`, `package.json`, `vite.config.ts`, `index.html`,
`src/main.tsx`, everything in `src/app/`, `src/shared/`, `src/platform/`, `src/i18n/index.ts` (API surface),
`src/device/types.ts`, `src/device/pending-changes.ts`, `src/device/controller.ts` (toast/pending plumbing),
`src/features/devices/` (home, overview page, hero, stats, workspace tabs, `cards/DpiCard.tsx`,
`cards/PerformanceCards.tsx`, `cards/LightingCard.tsx`, `Diagnostics.tsx`), `src/features/settings/InterfaceSettings.tsx`,
`src/features/news/*`, `src/features/bridge/BridgeStatus.tsx` + `BridgeManualUpdate.tsx`,
`src/features/capture/CaptureDialog.tsx`, `src/features/profiles/Profiles.tsx` (head), all stylesheets
(`src/styles/index.css base.css controls.css shell.css home.css device.css settings.css instrument.css admin.css`
and `src/styles/areas/{performance,buttons,library,advanced,keychron,pages}.css`).

Reading: "a hardware control panel for people who tune their mouse by the number. Calm, dark, precise,
instrument-like. Dial ENERGY 1 / RHYTHM 2 / MOTION 1." (`DESIGN.md` header). Five principles, quoted from
`DESIGN.md` §Principles, drive every decision below:

1. **The device is the hero.** Simple name/connection info above a standalone contained render, directly on
   the page canvas — no card, no stage.
2. **Numbers first.** Settings read as figures: label above, value, unit after, meta under. All numbers tabular.
3. **Colour means something.** Accent = the active place / primary action / focus / fills. `--ok/--bad/--warn`
   mark real states only.
4. **Real data only.** Unknown values are omitted or shown "–". Empty states say why and what fills them.
5. **One idea per block.** Short sentence-case titles, no category overlines, no uppercase micro labels, no
   decorative dots/stripes/glows.

---

## 1. Information architecture

### 1.1 There is no router

Navigation is custom state, not a router library. The entire app is one mounted tree:

- `src/main.tsx` — entry: browser-capability guards → `createRoot(#control-app)` → `<App />` (or
  `<UnsupportedNotice />` when the browser/viewport can't run the app).
- `src/app/App.tsx` — holds `const [page, setPage] = useState<DesktopPage>("home")` and derives the visible page.
- `src/app/AppSidebar.tsx:24` — `export type DesktopPage = "home" | "dashboard" | "hardware-test" | "games" | "settings"`.

There are **no URLs for views**. The app lives at a single URL; there is no history integration, no deep
links. The only URL scheme is a dev-only preview hook: `?preview=list` opens the device shelf with fixtures,
`?preview=<fixture>` opens one device (fixture keys in `src/device/preview/preview-modes.ts`, e.g.
`egg-op1-v2`, `steelseries-gen2`) — `AGENTS.md:50-51`, wired in `src/main.tsx:77-84`.

State-driven "routing" resolves in `App.tsx:59-69`:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._

Navigation commands (`App.tsx:134-160`) call the `control` module (`src/device/controller.ts`), which owns
the authoritative snapshot (`getSnapshot`, `subscribe`):

- `navigate("settings")` → `control.openInterfaceSettings()` + `setPage("settings")`
- `navigate("dashboard")` → `control.showDeviceDashboard()` + `setPage("dashboard")`
- `navigate("hardware-test" | "games" | "home")` → `control.showDeviceList()` + `setPage(...)`
- `openDevice(index)` → `control.closeInterfaceSettings(); setPage("home"); control.openDeviceOverview(index)`
- Sidebar device rows call `openDevice`; workspace tabs call `control.setWorkspaceTab(tab)`.
- `snapshot.deviceView: "list" | "device"` (`src/device/types.ts:287`) is the controller's own notion of
  list-vs-device, which is why the derived `resolvedPage` can show the dashboard even when `page==="home"`.

When `page` or `snapshot.workspaceTab` changes, `App.tsx:112-117` scrolls the content panel
(`.full-desktop-content`) to top, smooth unless reduced motion. `OverviewPage.tsx:618-629` does the same on
tab change and *refocuses the newly active tab button* (`#workspace-tab-<tab>`) in a `requestAnimationFrame`.

### 1.2 Every view

| # | View (`DesktopPage`) | File | Contents |
|---|---|---|---|
| 1 | **Devices home** (default landing) | `src/features/devices/DevicesHome.tsx` | Page head ("Devices" + subtitle), swipeable device shelf (one block per authorized device + Add-device block), dots/arrows when overflowing |
| 2 | **Device dashboard** (a device is open) | `src/features/devices/OverviewPage.tsx` + `DeviceHero.tsx` + `Workspace` inside `OverviewPage.tsx` | Breadcrumb + device rail, workspace tabs, per-tab panels of setting cards; keyboards render `cards/KeyboardPanel.tsx` instead of the mouse `Workspace` |
| 3 | **Interface settings** | `src/features/settings/InterfaceSettings.tsx` | Grouped panels: Appearance (theme gallery), Language, Behaviour, Profile key, Driver previews (dev), About |
| 4 | **Hardware test** | `src/features/hardware-test/HardwareTestPage.tsx` | Sticky device sidebar + staged test run list with per-stage pass/fail/spin, progress bar, result banner, status panel (CSS: `src/styles/areas/pages.css:1-74`) |
| 5 | **Games** | `src/features/games/GamesPage.tsx`, `GameProfilePanel.tsx` | Games grid tiles; without the Bridge companion app a "needs Bridge" hero panel with download CTA; opening a game swaps to a game-profile editor that reuses the `Workspace` cards in draft mode (`Workspace` prop `gameProfile`) |

Lazy boundaries (`App.tsx:23-34`): `InterfaceSettings`, `HardwareTestPage`, `GamesPage`, `CaptureDialog`,
`ShareProfileDialog`, `WhatsNewDialog` are all `React.lazy` — the first paint is the device view, so nothing
behind a tab or a button is in the initial bundle. Suspense fallback is `null` (no skeleton flash).

Global overlays (mounted once in `App.tsx:216-232`): `CaptureDialog` (device diagnostics capture),
`WhatsNewDialog`, `ShareProfileDialog` — each conditionally rendered *and* lazy. Plus always-mounted
`HelpPanel` and `ToastHost`.

Per-card dialogs (pattern, all `<dialog>`-based): `SetupCodeDialog` (`features/buttons/`), `HitsTestDialog`
/ `SaveHitsPresetDialog` / `DeleteHitsPresetDialog` (`features/superstrike/`), `GameRequestDialog` +
`LocalApplicationDialog` (`features/games/`), shortcut-record dialog inside `Profiles.tsx`
(CSS `.shortcut-dialog` in `areas/library.css:90-105`).

### 1.3 Sidebar contents, in order

`src/app/AppSidebar.tsx` (DOM order):

1. **Head** (`om-sidebar-head`): brand link (`logo.png` 14×21 + "OpenMouse" + build label, e.g. "2.0.207") →
   collapses to the mark only; collapse/expand icon button (`ChevronLeft/Right`, `aria-expanded`,
   label from `nav.collapse`/`nav.expand`), persisted in `localStorage["openmouse-sidebar-collapsed-v1"]`
   (`App.tsx:36-44,123-132`).
2. **Main nav** (`nav.om-nav`, `aria-label` "Main"): `LayoutGrid` Devices, `Activity` Hardware test,
   `Gamepad2` Games. Icons are lucide at `strokeWidth={1.8}`, `aria-hidden`; active item = Devices for both
   home and dashboard.
3. **Your devices** section (only when `devices.length > 0`): heading `om-side-heading` + `<ul>` of
   `SidebarDeviceRow` — 36×36 thumbnail tile, live dot (green, 2px ink ring) when selected+connected, name,
   and sub-line: `BatteryIcon` + percent when known, else "Connected"/"Not connected". Clicking opens that
   device's dashboard.
4. **Footer** (`om-sidebar-foot`, `margin-top:auto`, hairline top border): `BookOpen` Docs ↗ (external link),
   `Megaphone` What's new (opens `WhatsNewDialog`), **Help & feedback** Discord row (custom `DiscordIcon`,
   sub-line "Join the community server", external ↗), `SettingsIcon` Settings, and finally
   `BridgeStatusButton` — a status line with an `om-dot` (ok when connected), "Bridge connected/not running",
   an "Update available" pill when outdated, opening a 300px popover with status facts and a download link
   (`features/bridge/BridgeStatus.tsx`).

### 1.4 Default landing & empty / no-device state

- Landing is **home**. If a device is already open (`deviceView === "device"`), the app lands on its
  dashboard instead (`App.tsx:67-69`).
- **No devices yet**: the same shelf renders with only the Add-device block, but the shell gets
  `om-shell.is-empty` and `om-home.is-empty` — the block grows (`min-height` clamp up to 620px, 22px title),
  and its button becomes `is-primary` (the one primary action per view rule) (`home.css:150-154`,
  `DevicesHome.tsx:181-204`). The Add block crossfades renders of supported mice every 3.8s
  (`MouseArtworkShowcase`, `DevicesHome.tsx:12-28`), stopped by reduced motion.
- **Device not connected** (authorized but offline): block keeps its artwork and "Not connected" badge; the
  stats row reads "Open it to read its settings".
- **Keyboard active**: `snapshot.keyboard` is a `KeyboardView`; `status` (mouse) stays null so the two never
  mix (`src/device/types.ts:167-241`); the dashboard shows `KeyboardPanel` and family-specific tabs
  (`workspace-tabs.ts:32-43`: e.g. keychron → overview/performance/buttons/profiles/advanced, wooting →
  overview/performance/lighting/profiles/advanced).

### 1.5 Workspace tabs (device page)

`WORKSPACE_TAB_ORDER` (`src/device/types.ts:17-26`): `overview, performance, buttons, macro, lighting,
receiver, profiles, advanced`. Tab presence is **capability-driven** (`workspace-tabs.ts:4-23`): buttons tab
only if any button-ish card exists, macro only if a macro card exists, lighting hidden for one device family
via `hideLighting`, receiver only for Keychron receivers. Profiles is always moved last
(`OverviewPage.tsx:634-636`). Tab icons (`OverviewPage.tsx:82-91`): overview `Gauge`, performance `BarChart3`,
lighting `Lightbulb`, buttons `MousePointerClick`, macro `Keyboard`, profiles `Layers`, advanced `Settings2`,
receiver `Usb`.

---

## 2. App shell anatomy

### 2.1 Root structure

`App.tsx:166-235`:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._

Shell state classes (`App.tsx:168-177`): `is-empty` (no device), `sidebar-collapsed`, `reduce-interface-motion`
(from the Animations preference), `has-pending-changes` (adds bottom padding to `.om-page`, see §2.5).
`data-interface-theme` is mirrored on `<html>` (`App.tsx:105-110`) so any subtree can paint itself in a
theme; 12 themes are full token sets (`DESIGN.md` §Tokens). `full-desktop-main`/`full-desktop-content` are
semantic hooks (used by `OverviewPage.tsx:619` to find the scroll container); they carry no CSS.

### 2.2 The grid

`src/styles/shell.css:1-14`:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._

Layout tokens (`tokens.css:27-51`): `--sidebar-w: 248px`, `--sidebar-w-collapsed: 68px`, `--sidebar-inline: 10px`,
`--nav-h: 36px`, `--nav-inline: 10px`, `--nav-icon: 17px`, `--page-x: 32px`, `--page-top: 28px`,
`--content-w: 1160px`, `--panel-pad: 16px`, `--panel-gap: 16px`, `--row-min: 40px`, `--control-h: 32px`,
`--switch-w/h/thumb: 36/20/16px`, `--tab-well-h: 40px`, `--tab-h: 32px`, `--tab-pad/-gap: 4px`,
`--rail-w: 280px`, `--rail-w-medium: 220px`, `--rail-gap: 16px`, `--rail-art-stacked: 128px`.
Radii: `--r-xs: 3px` `--r-sm: 6px` `--r-md: 10px` `--r-lg: 14px`. Durations: `--t-fast: 120ms`,
`--t-base: 180ms`, `--t-slow: 260ms`, `--ease: cubic-bezier(0.2,0.7,0.2,1)`.

Scroll model: the **sidebar scrolls itself** (`overflow-y: auto`) and **`.om-content` is the single page
scroll container** (`shell.css:138`: `flex:1; min-height:0; overflow-y:auto; overflow-x:hidden;
scroll-behavior:smooth`). `.om-main` is `overflow:hidden` so floating bars clip to the column. Pages center:
`.om-page { max-width: calc(var(--content-w) + 2*var(--page-x)); margin-inline: auto; padding: 28px 32px 120px;
display:grid; gap: 16px; align-content:start }` (`shell.css:139`).

### 2.3 Sidebar details

`shell.css:18-129`. Column flex with 18px gaps, `padding: 14px 10px 12px`, `background: var(--ink-0)`,
`border-inline-end: 1px solid var(--line-1)` (hairline chrome edge, `DESIGN.md` §Structure).

- **Nav item** (`om-nav-item`): full-width 36px row, radius 6, 10px inline padding, 13px/500,
  `color: var(--text-2)`; hover → `--glint` wash + `--text-1`; active → `background: var(--surface-2)`,
  `box-shadow: var(--lit)` (the signature 1px lit edge), icon goes accent. Icon slot 17px, `--text-3`,
  hover `--text-2`, active accent. External rows append `om-nav-ext` "↗" pinned `margin-inline-start:auto`.
  `aria-current="page"` on the active internal button (`AppSidebar.tsx:60`).
- **Device row** (`om-side-device`): min-height 46px; 36×36 art tile (`--surface-3` bg, radius 6, 30×30
  `object-fit: contain` img); live dot 9px `--ok` with 2px `--ink-0` ring at the art corner; name 12.5px/600
  ellipsized; sub-line with `BatteryIcon` (18×9) + tabular percent. Hover `--glint`; active `--surface-2` + `--lit`.
- **Collapsed mode** (`is-collapsed`): inline padding 10px; head becomes a column (brand mark centered, then
  the toggle); every text label switches to the **clip pattern** — `position:absolute; width:1px; height:1px;
  overflow:hidden; clip: rect(0 0 0 0)` (`shell.css:126`) — i.e. still in the a11y tree, not `display:none`;
  rows center their icons; `title` attributes supply tooltips; the Bridge "Update" pill is hidden.
- **Bridge popover** (`om-bridge-pop`): fixed-position (JS-measured against the trigger, RTL- and
  collapsed-aware, `BridgeStatus.tsx:41-55`), 300px, `--solid-1` bg, 1px `--line-2` border, radius 14,
  `--shadow-float`, `om-pop-in 140ms` rise; closes on outside click/Escape, focus returns to the trigger.

### 2.4 Top strips inside the main column

There is **no top app bar / header**. The main column starts with two optional full-width strips above the
scroll area:

- **`BridgeManualUpdate`** (`features/bridge/BridgeManualUpdate.tsx`) — `role="alert"` warning strip using
  `news-banner news-banner-warning` chrome: `TriangleAlert` icon, body text, per-OS install step (Linux gets a
  copyable `code` command with `user-select: all`), a primary Download button, and a dismiss (session-only:
  "returns while the version is still old").
- **`NewsBanner`** (`features/news/NewsBanner.tsx`) — `news-banner` strip: `min-height:38px`, icon per level
  (`info` Info / `warning` AlertTriangle / `critical` OctagonAlert; colors `--info/--warn/--bad`), message as
  an underline-styled link when it has a URL, `×` dismiss. `role="alert"` for critical, `role="status"`
  otherwise. Dismissal memory: **info → localStorage (forever), warning/critical → sessionStorage (this
  session)** — closing a critical notice cannot permanently hide it (`NewsBanner.tsx:23-40`).
  Polling: fetch immediately, then every 10 min; failures ≥3 back off to hourly; skips while
  `document.hidden` and re-fetches on `visibilitychange`; 15s abort timeout; CDN URL with a same-origin
  `/news.json` fallback so offline/corporate networks still get the notice (`news.ts:17-45`).

### 2.5 Pending-changes bar (the "apply bar")

`src/app/PendingBar.tsx` + `shell.css:165-196`. The signature interaction of the app:

- **Appears** only when `snapshot.pending.count > 0 && !pending.suppressed`. Reads only what it needs via
  `useControlSelector` (selector-level subscription, no full-snapshot rerender).
- **Anatomy**: `#pending-changes-bar .apply-bar[.is-applying]`, `role="region"` + label. Contents:
  `PenLine` icon (17px, accent), count text — "1 pending change" / "N pending changes" — an `em.apply-bar-summary`
  with the staged setting labels joined by " · " (ellipsisized), then actions: `Revert` (ghost-ish,
  `#pending-revert`) and `Apply` (accent-filled, `#pending-flash`), both 32px tall, disabled while `busy`.
  While applying, the Apply label switches to "Applying…" and the button drops to `opacity:.7`.
- **Placement/animation**: absolutely positioned at the bottom of `.om-main` — `inset-inline: 0; bottom: 20px;
  width: min(680px, calc(100% - 48px)); margin-inline: auto` (a centered floating pill), `--solid-2`
  background, `--lit` edge + `--shadow-float`, radius `--r-md`, entering with `om-rise` (opacity 0 → 1,
  translateY 8px → 0, `--t-slow`). Because it floats over content, `has-pending-changes .om-page` gets
  `padding-bottom: 140px` so it never covers the last card.
- **Behavior**: `Revert` → `control.revertPendingChanges()` (re-reads device values, clears the stage);
  `Apply` → `control.flashPendingChanges()` (writes staged batches to the device). See §5.1 for the model.
- The whole shell also gets `has-pending-changes`, and cards whose keys are staged get `is-staged`
  (accent outline) with `data-pending-key` attributes for tests.

### 2.6 Toasts

`src/app/Toasts.tsx` + `shell.css:198-226`; lifecycle in `controller.ts:806-838`.

- **Position**: fixed bottom-right (`inset-inline-end: 20px; bottom: 20px`, z-index 60) — stacked column,
  gap 8px, width `min(380px, 100vw - 40px)`. Newest first (array is prepend + sliced to `TOAST_LIMIT = 4`).
- **Anatomy**: `article.toast toast-<kind>[ toast-prominent][ is-leaving]` inside
  `div.toast-stack[role="status"][aria-live="polite"]`. Grid `18px 1fr 26px`: hand-drawn stroke icon
  (kind-colored), copy block (`strong` title, optional `span` detail, optional `a.toast-action` with a small
  arrow → external), and a dismiss `×` button (`aria-label` "Dismiss").
- **Kinds & duration**: success 6s, info 7s, warning 9s, error 10s (`TOAST_TIMEOUT_MS`). `persistent: true`
  skips the timer (connection errors). Exit: `is-leaving` class → fade/translate 180ms (`TOAST_EXIT_MS`),
  then removed. Same kind+title replaces instead of stacking (`controller.ts:822`).
- **Variants**: `toast-prominent` adds an inset accent ring (used for the Chrome-153 Razer blocking notice,
  which also carries an action link). Enter animation `om-rise` per toast.
- **Sound**: each newly appearing toast plays a chime via `platform/sound-manager.ts` — pure WebAudio
  oscillators, no audio files: success 659.25Hz, info 523.25Hz, warning 392Hz, error 311.13Hz; non-error
  kinds play a two-note arpeggio (base, base×1.25), 0.3 gain with exponential decay over ~0.4s. The
  AudioContext is created lazily, unlocked on the first `pointerdown` (capture), and a toast arriving while
  still suspended is queued and replayed on unlock. Disabled entirely by the Sounds preference
  (`App.tsx:119-121` → `setSoundsEnabled`).

### 2.7 Help overlay ("AI overlay" / instant answers)

`src/app/HelpPanel.tsx` + `shell.css:228-287`. A floating assistant, always mounted:

- **Launcher**: fixed bottom-right (same corner as toasts but above them visually when closed:
  `bottom: 22px; inset-inline-end: 20px`, z-60), a 44px circle of `--solid-1` with hairline ring +
  `--shadow-float`, `CircleHelp` icon 20px; hover lifts 2px; when open the icon becomes `X` and the button
  stays pressed (`is-open`). `aria-expanded` + `aria-controls` to the panel id.
- **Panel** (`role="dialog"`, `aria-labelledby`): fixed 380px wide above the launcher
  (`bottom: 78px`), `max-height: calc(100vh - 120px)`, `--solid-1`, border + radius 14 + float shadow,
  `om-rise` enter. Header (title + subtitle), an accordion of five FAQ topics (chevron rotates 180° when
  open; the open row gets a `--surface-2` wash), and a footer with a 2-up grid of buttons: FAQ ↗ and
  Join Discord (accent Discord mark on `--discord` token).
- **Behavior**: Escape closes and refocuses the launcher; outside `pointerdown` closes. Content keys are
  the `ai.topic1…ai.linuxTopicAns` set (`HelpPanel.tsx:7-13`) — "instant answers" for the most common
  questions, no chat backend.

### 2.8 Offline banner

`platform/offline-banner.ts` + `offline-banner.css` — deliberately **outside React**: a plain `<div>` appended
to `body` at startup (before the app renders), so it survives any app state.

- `role="status" aria-live="polite"`; **empty text while online so the live region only speaks on change**.
- Fixed, bottom-centered pill (`bottom: 20px`, `width: fit-content`, z-index 200 — above toasts/help),
  `--solid-2`, border `--line-2`, radius 10, float shadow; hidden via `opacity:0; translateY(8px)` and
  `.is-visible` transitions (`--t-base`); transitions removed under both reduced-motion systems.
- Syncs on `online`/`offline` events, on `storage` (another tab changed the locale), and on a custom
  `openmouse-localechange` event that the app dispatches when a lazy locale table resolves (`App.tsx:99-102`).

### 2.9 Minimum viewport & "mobile"

The app has **no responsive mobile layout** — it refuses to run small. `useViewportTooSmall.ts`
(`useSyncExternalStore` over one shared `matchMedia("(max-width: 899px), (max-height: 599px)")`) swaps the
whole tree for `UnsupportedNotice` ("Make the window bigger." + the 900×600 requirement, `main.tsx:40-53`).
`UnsupportedNotice.tsx` renders `.small-screen-blocker`: centered column, standalone logo, 22–28px balanced
headline, ≤48ch body, optional primary "Download Bridge" button — CSS `areas/pages.css:217-220`.
The same component renders the browser-support notices from `platform/browser-support.ts` (no WebHID →
"Install Bridge, or use a Chromium browser" with Bridge CTA; handheld; insecure; outdated).

So "desktop width" is ≥900×600, and the "mobile" wireframe is that blocker.

### 2.10 The ASCII field (background identity motif)

`shared/AsciiField.tsx` + `shared/ascii.ts` + `shell.css:296-310`; spec'd in `DESIGN.md` §ASCII field.

- A decorative, `aria-hidden`, `pointer-events:none` absolutely-positioned field behind the sidebar *and*
  main (z-0; the columns are z-1 on `--ground`). Top-right anchored (`[dir=rtl]` mirrors it with
  `scaleX(-1)` on the left).
- 40 rows, 24–104 columns ≈ up to 42% of window width, font `--font-ascii` (Cascadia Mono) 11px/500 on a
  15.4px line; ramp ` .:-=+*#%@`; value-noise-shaped accent glow from the top-right corner; alpha per-row
  (max 0.24) fading out below the middle.
- Rows are pure strings; only the column count and a per-session seed decide them, so resizes that keep the
  column count reuse the previous field. On load and on theme change the field **sweeps in once**: rows
  animate `translateX(220px) → 0` over 234ms with per-row delays (stagger 0.55 of a 520ms total sweep),
  `cubic-bezier(.333,1,.667,1)`. Both reduced-motion systems kill it.
- The generator is verified against a Rust-generated golden file (`ascii-golden.json`, `ascii.test.ts`) —
  the same field as the OpenMouse Desktop app, ported line for line.

### 2.11 Wireframes

Desktop (≥900×600; sidebar expanded, pending changes present, news hidden):

```
┌────────────┬────────────────────────────────────────────────────────────────────────────┐
│  SIDEBAR   │  MAIN  .om-main (flex column, overflow hidden)                             │
│  ink-0     │ ┌────────────────────────────────────────────────────────────────────────┐ │
│  248px     │ │ (optional top strip: news banner / bridge update, 38px)                 │ │
│            │ ├────────────────────────────────────────────────────────────────────────┤ │
│ ▣ OpenMouse│ │  .om-content  ← the only vertical scroll container                      │ │
│    2.0.207 │ │  ┌──────────────────────────────────────────────────────────────────┐  │ │
│ [«]        │ │  │ .om-page  (centered, max 1160+64, pad 28/32/…)                     │  │ │
│            │ │  │                                                            │  │ │
│ ▤ Devices  │ │  │  .om-page-head   h1 22px + .om-meta                            │  │ │
│ ⚡ Hard.test│ │  │                                                            │  │ │
│ ✦ Games    │ │  │  panel / card / hero …  (grid, gap 16)                       │  │ │
│            │ │  │  …                                                        │  │ │
│ YOUR DEVICES│ │  │  …                                                        │  │ │
│ [▮] LX5    │ │  │  …                                                        │  │ │
│  ⚡80%     │ │  │                                                            │  │ │
│ [▮] K1 Pro │ │  │  (pad-bottom 140 while changes are pending)                │  │ │
│  Not conn. │ │  └────────────────────────────────────────────────────────────┘  │ │
│            │ │                    (ASCII field glows through the page ground)   │ │
│ ▤ Docs ↗   │ ├────────────────────────────────────────────────────────────────────┤ │
│ 📣 What'snew│ │                                              ┌──────────────────────┐│ │
│ ◎ Help&feed │ │      floating, centered, bottom 20px          │ ✎ 2 pending · DPI ·… ││ │
│ ⚙ Settings  │ │      width min(680, 100%-48)                   │   [Revert] [Apply]  ││ │
│ ● Bridge ▮ │ │                                              └──────────────────────┘│ │
│            │ │                                       ( ? )  ← help launcher, 44px circle │ │
│            │ │  toasts stack ↘ fixed bottom-right, z60                            │ │
└────────────┴─┴────────────────────────────────────────────────────────────────────────┘
```

Sidebar collapsed: the left column becomes a 68px icon rail (labels sr-clipped, tooltips on hover);
everything else identical, animated by transitioning the grid column width.

"Mobile" (<900×600 or <600 height) — full-window blocker, no shell:

```
┌──────────────────────────────────────────────┐
│                                              │
│                 ▣  (logo 28×42)              │
│                                              │
│           Make the window bigger.            │
│  OpenMouse lays its device controls out      │
│  side by side and needs at least             │
│  900 × 600 pixels. Resize the window, or     │
│  move to a larger display.                   │
│                                              │
│         [ ↓ Download Bridge ]   (only for      │
│          browser-support variants)            │
└──────────────────────────────────────────────┘
```

(Offline banner overlays any view as a centered bottom pill above everything, z200.)

---

## 3. Component primitive inventory

Conventions that apply to *every* primitive:

- Focus: `:focus { outline: none }` globally, and `:focus-visible` gets `box-shadow: var(--focus)` — the
  accent gap ring (`base.css:32-34`). It is never removed (`DESIGN.md` §Controls).
- Buttons reset: `background:none; border:0; padding:0; cursor:pointer` (`base.css:23`); inputs inherit font.
- Tabular numerals: `output, .num, input[type=number]` (`base.css:28`) — the app's numbers-first rule.
- Scrollbars: thin, `--line-3` thumb, transparent track, 10px with 3px transparent border (overlay style).
- Text selection: `body { user-select:none }` so dragging controls never highlights labels; inputs,
  textareas and live regions re-enable it (`base.css:63-65`).
- Icons: lucide-react, `strokeWidth` 1.8–2.2, `currentColor`, `aria-hidden="true"` always; color
  `--text-3` at rest, accent when active. Every icon sits next to text saying the same thing.
- Reduced motion: `.reduce-interface-motion *` and `@media (prefers-reduced-motion: reduce)` clamp all
  animation/transition durations to 1ms and force `scroll-behavior:auto` (`base.css:49-62`); specific
  animations are also individually disabled (see §5.9).

### 3.1 `SwitchButton` — toggle switch

`src/shared/ui.tsx:15-50`; CSS `controls.css:154-179`.

- **Props**: `{ id?, value: boolean|null|undefined, label?, disabled?, onChange(next:boolean) }`.
- **Anatomy**: `<button role="switch" class="switch-button[ is-na][ is-on]">` containing
  `<span class="switch-thumb">` with a `Check` (10px, stroke 3.4) when on. Unavailable (`value == null`) →
  class `is-na` + `<span class="switch-na">N/A</span>` (auto-width pill) and the button is disabled.
- **ARIA**: `role="switch"`, `aria-checked` (false when unsupported), `aria-label` = label (+ ", unavailable
  on this device" when N/A).
- **Looks**: track 36×20, radius 10, `--well` + `--inset-shadow`; thumb 16px circle on `--key` with
  `--key-shadow`; ON → track becomes `--accent`, thumb translates +16px (−16px in RTL via
  `[dir="rtl"]` rule) and flips to `--on-accent` with a `--t-base` transform. Disabled `opacity:.5`.

### 3.2 `SwitchRow` — label + switch row (and the feature-tile mode)

`src/shared/ui.tsx:80-124`; CSS `controls.css:181-186` + `instrument.css:59-131`.

- **Props**: `{ id?, label, value, disabled?, onChange, hidden?, labelId?, icon?: LucideIcon }`.
- **Icon resolution**: if no `icon` prop, `FEATURE_ICONS` regex table (`ui.tsx:52-72`) maps setting ids to
  lucide icons (`motion-sync→Activity`, `debounce→Timer`, `sensor|cpi|dpi→Crosshair`, …).
- **Anatomy**: `div.switch-row[.has-icon][data-state=on|off|na][data-inert]` → optional
  `span.switch-row-icon` (28×28 tile, radius 8) → `span.switch-row-label` → `SwitchButton`. The *whole row*
  is clickable (delegated onClick skips when the target is inside a button/a/input/select/label) — a large
  hit target; `data-inert` rows (N/A or disabled) don't get the pointer cursor.
- **Tile mode** — when a card contains **multiple sibling SwitchRows**, CSS `:has(> .switch-row ~ .switch-row)`
  reshapes them into a responsive tile grid: each row becomes a 96px-tile with a `grid-template-areas:
  "icon switch" / "label label"` card look, hover wash, and an ON state that paints a radial accent glow
  (mirrored for RTL) with an accent ring (`instrument.css:69-111`). This is the "feature switches are tiles"
  rule from `DESIGN.md` §App layout.

### 3.3 `Segmented` — segmented control

`src/shared/ui.tsx:126-168`; CSS `controls.css:188-208`.

- **Props**: `{ options: ReadonlyArray<{value, label, hidden?, disabled?}>, value, onChange, ariaLabel,
  className?, disabled?, id? }` (generic over `string|number`).
- **Anatomy**: `div.segmented[role="group"][aria-label]` (a **well**: `--well` bg + `--inset-shadow`,
  radius 6, 3px padding, 2px gap) of buttons `flex:1 0 auto; min-width:44px; height:28px`.
- **States**: idle `--text-3`; hover (non-selected) `--text-1`; selected gets class `selected` → raised key
  (`--key` bg + `--key-shadow`) + `--text-1`; `aria-pressed` on each option; disabled options `opacity:.4`.
  Wraps when too many options (flex-wrap) — e.g. lighting effect lists.

### 3.4 `OptionMenu` — custom dropdown (replaces every native select in cards)

`src/shared/ui.tsx:170-313`; CSS `controls.css:210-247`.

- **Props**: `{ id?, options, value, onChange, ariaLabel, disabled? }`; `options: {value, label, hidden?,
  disabled?}[]`. The `id` lands on the *trigger* so legacy selectors/tests keep working.
- **Anatomy**: `div.option-menu[.is-open]` → `button.option-menu-trigger[aria-haspopup="listbox"]`
  (32px, raised `--btn` chrome, current label + `ChevronDown` 14px that rotates 180° when open) →
  `ul.option-menu-list[role="listbox"]`: absolutely positioned below (4px), `--solid-2`, radius 6,
  `--lit` + `--shadow-float`, 4px padding, options are `li[role="option"]` 32px rows; selected adds
  `is-selected` (600 weight + an accent dot via `::after`, `margin-inline-start:auto`); disabled options
  `aria-disabled` + `opacity:.4`. Max-height 300px, scroll; width `max-content` up to 320px.
- **Keyboard**: trigger opens on `ArrowDown/Enter/Space` (native click plus explicit handler); list
  supports `ArrowUp/ArrowDown` (roving focus over enabled options, wrapping, focusing the exact option id),
  `Enter/Space` selects, `Tab` closes, `Escape` closes anywhere and refocuses the trigger; outside click
  closes. Initial `active` tracks the current value.
- Native `<select>` still exists for a few places (keyboard profile picker, assignment selects) and is
  restyled to match (`controls.css:249-257`).

### 3.5 `StepperSlider` — stepper + range slider combo

`src/shared/ui.tsx:323-453`; CSS `controls.css:302-322`.

- **Props**: `{ id, label, badge?, toggle?, value, min, max, step, scale: [lo, mid, hi],
  formatValue(shown) => string, disabled?, pendingKey?, onCommit(next) => void|Promise }`. `toggle` renders a
  control (e.g. an on/off SwitchRow) above the slider head; `badge` renders a small pill next to the label
  (e.g. "Locked").
- **Anatomy**: `div.stepper-slider[data-pending-key]` → optional toggle zone → head
  (`span.stepper-slider-title` with optional `em.stepper-slider-badge`, and `output[htmlFor=id]` showing
  the formatted value) → `div.stepper-slider-inputs` = `[− button][input[type=range]][+ button]`
  (grid `28px 1fr 28px`) → `div.stepper-slider-scale` (three end labels: lo / mid / hi, aria-hidden).
- **Range styling**: custom webkit/moz tracks — 4px rounded track filled with
  `linear-gradient(90deg, var(--accent) var(--fill), rgb(var(--tint-rgb)/0.14) var(--fill))`; the component
  sets `--fill` as a percentage style; thumb 14px circle `--text-1` with an accent focus halo
  (`controls.css:271-300`). Focus ring applies to the thumb only.
- **Interaction contract** (documented in the component's doc comment): *drag previews locally and commits
  on release; steppers commit immediately.* `onInput` updates a local `dragging` state; the **native
  `change` event** (added via `addEventListener`, because Preact maps JSX onChange to input) performs the
  commit. `commit` holds the preview until the async write/read-back settles (a revision counter cancels
  stale settles), so a failed write falls back to the last confirmed device value — no optimistic UI lies.
  Stepper buttons disable at the bounds (`shown <= min` / `>= max`); `onPointerCancel`/`onBlur` clear a
  non-pending preview.
- **ARIA**: the formatted readout doubles as `aria-valuetext` — locale-neutral; steppers have
  `aria-label` "<label>: decrease/increase"; scale labels are aria-hidden.

### 3.6 `SliderField` — StepperSlider + exact-value number input

`src/shared/ui.tsx:461-506`; CSS `controls.css:308-310`.

- Wraps `StepperSlider` and appends `label.slider-field-input` = unit caption + `input[type=number]`
  (72–96px, right-aligned, `inputMode="decimal"`). Layout grid `minmax(0,1fr) minmax(72px,96px)`.
- Typing commits on **blur or Enter**; accepts "," as decimal separator; out-of-range/non-finite/unchanged
  input snaps back to the shown value. While focused, external value changes don't clobber the field.
  "The field is never edited optimistically" — commits flow through `onCommit` like everything else.
  A `null` value leaves the field empty (e.g. Mixed badge case: re-typing the first key's value applies it
  to the rest).

### 3.7 `RateSlider` — discrete rate button strip

`src/shared/ui.tsx:512-571`; CSS `controls.css:324-345` + bar-chart mode `instrument.css:133-168`.

- **Props**: `{ id?, options: number[], valueHz, label?, disabled?, hidden?, onChange(hz), locale?,
  hoursAt?(hz) => number|null }`. Rates ≥1000 render short ("8K").
- **Anatomy**: `div.rate-slider` → optional head (`span` label + `output` "N Hz") → `div.rate-slider-buttons
  [role="group"]` = a segmented well of equal-flex 32px buttons, `aria-pressed` for the active one.
- **States**: active button raised key + a 14×2px accent underline (`::after`); hover lightens; per-button
  `title` tooltip adds "about N h per charge" when `hoursAt` known, plus a `<small class="rate-slider-hours">`
  line under the strip.
- **Bar-chart mode**: inside `#polling-card` (and keyboard scan/polling cards), each button grows to 74px
  tall and renders a CSS bar whose height is `calc(6px + var(--lvl)*4px)` (nth-child sets `--lvl` 1..8);
  bars left of the active one tint accent-soft, the active bar is solid accent with a 14px glow — the
  buttons literally draw the polling-rate staircase.

### 3.8 `BatteryIcon` — custom SVG battery

`src/shared/ui.tsx:573-624` (React) and `shared/battery-icon.ts` (string/markup variant for non-React
surfaces, routed through the Trusted Types policy `platform/trusted-types.ts`); CSS `controls.css:139-152`.

- **Props**: `{ percent: number|null|undefined, state: MouseStatus["batteryState"] }`.
- **Anatomy**: inline `svg.battery-icon.is-{ok|charging|low|dead|unknown}` viewBox 0 0 30 15: outline shell
  + cap, inner track, and a fill rect whose width tracks the level (min visible width 1.4); charging adds a
  bolt path used both as glyph and as a mask so the fill shows *through* the bolt; dead draws a cross.
- **State colors**: default `--text-2`; ok fill `--text-1`; charging whole icon `--ok`; low/dead `--bad`;
  unknown `--text-4`. Sizes: 22×11 default, 18×9 in sidebar/dense rows. `aria-hidden` — the percent always
  appears as text beside it. `LOW_BATTERY_PERCENT = 20`.

### 3.9 `Collapsible` — details/summary accordion section

`src/shared/ui.tsx:626-670`; CSS `controls.css:347-368`.

- **Props**: `{ id?, className, overline, title, open, onToggle?, hidden?, children }`. Renders a real
  `<details>` (open state driven by effect + `onToggle` event) with a custom `<summary>`: hidden marker,
  52px row, title + a chevron built from a rotated 8px CSS border corner (`i`) that flips 45°→−135° on open.
  The `overline` `<small>` is visually hidden (DESIGN.md bans overlines) but kept in the DOM for semantics —
  the class decides the body class (`egg-collapsible` vs `egg-experimental`).

### 3.10 `CardSlot` / `slotCards` / `iconForCard` — the masonry card wrapper

`src/shared/CardSlot.tsx`; CSS `instrument.css:1-58`.

- `slotCards(cards)` maps a card array into `div.card-slot[.is-wide][data-card=<key>]` wrappers, looking the
  card's React `key` up in the `GLYPHS` table (56 entries: `dpi→Crosshair`, `polling→Activity`,
  `debounce→Timer`, `lighting→Lightbulb`, macros `→Command`, receivers `→Usb`, … falling back to the
  `FEATURE_ICONS` regexes). The glyph renders as `span.card-glyph` — a 30×30 rounded accent-tinted tile
  (accent gradient + inset ring + soft glow) pinned to the card's top-left corner, `pointer-events:none`;
  cards with a heading shift their heading 40px right to make room.
- `WIDE` set (`dpi`, `eggpolling`, `eggcpi`, `eggbuttons`, all macro cards, `lighting-tab`,
  `button-mapping`, `keychron-dynamic`, `keychron-receiver-buttons`) — wide cards span all columns.
- **`.card-flow`** is the masonry: `columns: 2 400px; column-gap:16px` with `break-inside:avoid` children
  (→1 column under 720px). Wide cards and `<details>` use `column-span: all`. Two exceptions switch to
  grid: `#pulsar-advanced` (advanced tab) and `.keychron-performance` become
  `repeat(auto-fit, minmax(min(100%,300px),1fr))` grids where wide cards span `1/-1`. Empty or hidden-first
  slots don't render.

### 3.11 `ColorPicker` — HSV canvas picker

`src/shared/ColorPicker.tsx`; CSS `areas/library.css:25-35`.

- **Props**: `{ id, value: "#rrggbb", disabled?, ariaLabel, onChange(hex) }`.
- **Anatomy**: `div.lighting-color-picker[.is-disabled]` → a hidden input (keeps the id for form/tests)
  → SV panel (canvas painted with hue + white/black gradients, DPR-aware via `fitCanvas`, redrawn on hue
  change and ResizeObserver) with a 14px ring thumb at the SV position → hue bar canvas with its own
  vertical-bar thumb → actions row: live swatch + hex text input (`font-mono`, maxLength 7).
- **Interaction**: pointer capture on the panel and the bar; **commit only on release** (`onChange` fires
  once per drag end, value compared against current); hex input commits on blur/Enter and reverts invalid
  input to the current color. External `value` changes sync the thumb/hex unless a drag is active.
- A sibling primitive `StageColorPicker` in `cards/DpiCard.tsx:827-860` wraps a *native*
  `input[type=color]` behind a colored chip, committing on the native `change` (not `input`) so the mouse is
  written once.

### 3.12 `AsciiField` — see §2.10 (primitive because any page can mount it; it takes `theme` +
`reducedMotion` props).

### 3.13 Buttons — `.om-btn` family (class-based primitive)

`controls.css:35-63` + `shell.css:134-135`.

- Base: inline-flex, centered, `height: var(--control-h)` (32px), `padding-inline: 13px`, radius 6,
  raised chrome (`--btn` bg + `--btn-shadow`), 12.5px/600, 7px icon gap (icons 15px).
- Variants: `is-primary` (accent fill, `--on-accent` text, `--primary-shadow`; hover = `color-mix(accent 88%,
  white)`), `is-ghost` (transparent, hover `--glint`), `is-danger` (`--bad` text), `is-danger-solid` (solid
  `--bad` fill for confirmations, hover `brightness(1.08)`; `home.css:134-135`), `is-lg` (38px), `is-sm`
  (26px), `is-icon` (32×32 square; `is-sm` 26). Disabled: `opacity:.45; cursor:default` (never a different
  color). The connect button (`.connect-button`) shares the base for legacy reasons.
- **Rule: one primary button per view** (`DESIGN.md` checklist) — e.g. the Add-device button only becomes
  primary when the shelf is empty.

### 3.14 Icon button — `.om-icon-btn` / `.icon-button`

`controls.css:65-76`. 30×30 grid-centered, transparent, radius 6, `--text-2`; hover `--glint` + `--text-1`;
disabled `.4`. `is-active` variant (accent on `--accent-soft`) marks toggled states (e.g. the active profile
row's eye). Used everywhere for row actions (refresh, share, close).

### 3.15 Badge, dot, chip, figure, kv list, stats, empty (class primitives)

`controls.css:78-137`:

- **`.om-badge`** 22px pill, radius 3, `--surface-2`, 11px/600; variants `is-ok/is-bad/is-warn/is-accent`
  (13% color-mix tints). Live device badge = `is-ok` with a leading `om-dot`.
- **`.om-dot`** 7px status dot (default `--text-4`; `is-ok`, `is-bad`).
- **`.om-chip`** 28px inset well pill with tabular numbers — used for DPI stage readouts; `is-on` adds
  raised-key chrome and a `::before` 6px accent dot. `aria-current` when active.
- **`.om-fig`** — the "numbers first" figure: 28px/600 tabular value with an optional `.om-unit` (13px,
  `--text-3`, 4px margin); `is-sm` 18px. The device hero's setup panel uses `--fs-figure` (30px).
- **`.om-kv`** — key/value list: 38px rows, hairline separators, key `--text-3`, value 550 weight,
  right-aligned, tabular. Used in Bridge popover, hardware-test status, profile facts.
- **`.om-stats` / `.om-stat`** — inline stat cluster (12.5px): icon + `b` value + `om-muted` unit; wraps.
  `DeviceStats.tsx` composes connection icon + text, battery icon + percent + estimate tooltip, gauge + Hz,
  crosshair + DPI, layers + profile.
- **`.om-empty`** — empty state block: `strong` headline + ≤52ch `p` in `--text-3`; says why the space is
  empty and what fills it (e.g. battery chart: "OpenMouse records the battery every 5 minutes while this
  page is open. The chart appears after a few readings." — `DeviceHero.tsx:298-302`).
- **`.workspace-tab-empty`** — tab-level empty state: 28px-padded surface panel, bold title ("Buttons
  settings aren't available on this device") + small hint ("Choose another tab.") (`OverviewPage.tsx:483-492`).

### 3.16 Panel — `.om-panel` family (the card chrome)

`controls.css:1-34` + `setting-card` `controls.css:377-386`.

- `.om-panel`: radius 10, `--sheen`-over-`--surface-1`-over-`--ink-1` opaque stack (ASCII never shows
  through) + `--lit` edge. `is-lit` adds a faint top accent gradient — the featured panel of a page
  (Current setup).
- Structure: `.om-panel-head` (min 52px; 14px/16px/8px padding; `h2` 15px/600; optional `.om-meta`; optional
  `.om-end` right cluster) / `.om-panel-body` / `.om-panel-foot` (hairline top, meta text).
- **`.setting-card`** — the device-settings card: same chrome as a flex column with 16px padding and 12px
  gap; **`.is-staged`** adds `inset 0 0 0 1px var(--accent-line)` — a staged-but-unapplied change outline.
  The card spec: `data-pending-key="…"` attribute carries its pending keys for tests and for
  `is-staged` computation.
- **`.setting-heading`** — card header: left block (h2/h3 15px/600 + optional `p` meta; a `p:has(+h2)` is
  display:none — overline suppression in CSS), right side holds controls or an `output` value chip
  (radius 3, `--surface-2`, tabular; `.fw-badge-available` variant ok-tinted). Inline badge
  `.setting-scope` ("Per profile"/"Host") marks where a value lives.
- **`.setting-action`** — card footer line: left `span` shows "Staged: 12,000 DPI" vs "Current: 8,000 DPI"
  (`tp(locale,"common.staged"|"common.current")`), right may hold small accent buttons (generic
  `button:not(.om-btn)` restyling: 28px, accent fill).
- **`.setting-note` / `.field-note`** — 12px `--text-3` explainer; `.setting-note-warning` in `--warn`;
  `.setting-note-stable` reserves 3em so notes appearing don't reflow.
- **`.setting-row`** — settings-page row: 60px min, 12px/18px padding, hairline top, label block
  (`.setting-title` 600 + `.setting-description` meta) + `.setting-control` right-aligned;
  `.setting-row-block` switches control to full width. `.setting-label:only-child` hides (block rows).

### 3.17 Tabs — `.om-tabs` / `.om-tab` (device workspace)

`device.css:37-56` + `DeviceHero.tsx:99-118`.

- The tablist is a **well**: 40px tall container (`--tab-well-h`), 4px padding/gap, radius 10, gradient
  `--well` over `--ink-1` + inset shadow. Tabs: 32px keys, radius 6, 12.5px/600, icon 15px + label.
- States: hover `--glint`; active `is-active` raised key + accent icon; `role="tab"`, `aria-selected`,
  **roving tabindex** (0 active, −1 others), `id="workspace-tab-<tab>"`.
- Keyboard (`DeviceHero.tsx:42-54`): Left/Right cycle (direction flipped in RTL), Home/End jump; the handler
  sets the tab *and* focuses the next tab's DOM node directly. Single-tab devices skip the bar entirely
  (`tabs.length > 1` guard).
- Body: `div.om-device-body[role="tabpanel"][aria-labelledby="workspace-tab-<tab>"]` fades in
  (`om-fade`, `--t-base`).
- Sibling pattern `.assignment-layer-tabs` (library.css:77-79) is a smaller segmented variant for layer
  switching (primary / G-shift), keyed off `aria-selected`.

### 3.18 Dialogs — native `<dialog>` convention

`controls.css:452-473` + `WhatsNewDialog.tsx` (canonical), `CaptureDialog.tsx`, `areas/pages.css:168-215`.

- **Element**: `<dialog>` with `showModal()`/`close()` driven from an `open` prop effect (with
  `setAttribute("open")` fallback for stale browsers); `onClose` syncs prop state; **click-on-backdrop
  closes** (`event.target === dialog.current`); Escape comes free from the modal.
- **Chrome**: `max-width: min(560px, calc(100vw-48px))`, `max-height: calc(100vh-64px)`, radius 14,
  `--solid-2` bg, `--lit` + `--shadow-float`; `::backdrop` = `rgb(var(--shade-rgb)/0.6)` scrim; enter
  animation `om-dialog-in` (opacity + translateY 6px + scale .99, `--t-base`).
- **Structure**: `.om-dialog-head` (title h2 + right `om-icon-btn` close) / `.om-dialog-body` (12px gap
  stack, `--text-2`) / `.om-dialog-foot` (right-aligned buttons, hairline top). Whats's-new centers its
  body (logo, 1.75 line-height prose, `text-wrap: pretty`) and puts a ghost Close + primary Download in the foot.
- One legacy non-modal dialog (`.shortcut-dialog`) builds its own fixed backdrop + centered card
  (`library.css:90-105`) because it needs non-modal behavior.

### 3.19 Popovers / menus / tooltips

Three popover families, all hand-rolled (no headless lib):

1. **`OptionMenu` listbox** (§3.4) — in-flow below its trigger.
2. **Card ⋯ menu** (`om-device-menu`, `DevicesHome.tsx:62-136`, `home.css:108-133`): 28px trigger, menu
   absolutely positioned (190px, `--solid-1`, radius 10, float shadow, `role="menu"` with `role="menuitem"`
   rows 32px, icon + label; `.is-danger` rows in `--bad`). It morphs **in place into a confirm card**
   (`.is-confirm`: 280px, `role="alertdialog"` + labelled title, body, ghost Cancel + `is-danger-solid`
   Remove) — destructive confirmation without a modal.
3. **`BridgeStatusButton` popover** (§1.3/§2.3) — fixed-positioned dialog with JS measurement.
4. **`HelpPanel`** (§2.7) — fixed panel, not anchored.

Tooltips are **native `title` attributes only** (collapsed sidebar rows, connection details, battery
estimate, rate hours-per-charge, LOD titles). No custom tooltip component.

### 3.20 Lists

- **`.om-kv`** — see §3.15.
- **Profile rows** (`areas/library.css:50-70`, `Profiles.tsx`): disclosure header (`.profile-summary` with a
  summary button + refresh/share icon buttons + chevron) over a `max-height`-animated body
  (`profile-disclosure-body` with ResizeObserver-synced `scrollHeight`, `--t-slow`); each
  `.profile-row` = slot chip (32px well) + name/detail text stack + row action icon buttons; the open/active
  row gets `--glint`/`--accent-soft` washes.
- **Hardware-test stages** (`areas/pages.css:24-45`): grid `18px 1fr auto` rows, 44px, hairline separators;
  per-stage icon (pass `--ok`, fail `--bad`, running = CSS spinner `hardware-test-spin`, skip dash), label +
  detail/hint lines, right-side result pill (lowercased, tinted) and live numeric readout.
- **Games grid** (`areas/pages.css:99-115`): `repeat(auto-fill, minmax(176px,1fr))` tiles — 4:3 art stage
  (`--well` + inset shadow) + name; request-a-game tile variant; locked grid dims art.
- **DPI editor rows** (`areas/performance.css:105-160`): grid `[checkbox 32][index 36][value 92][slider 1fr]`
  (widen with X/Y axes), 44px rows, active row tinted accent 6.5%.

### 3.21 Progress / spinners / loading

No progress-bar component library; three hand-rolled patterns:

- `.hardware-test-progress` — 3px accent bar over `--well` (`areas/pages.css:43-45`), width transitions
  `--t-fast` linear; a `progress-wave::after` 30% indeterminate runner loops at 1400ms.
- `.hardware-test-stage-spin` — 12px CSS border spinner, 900ms linear infinite.
- **Busy-as-label**: buttons swap text ("Connecting…", "Applying…") and/or disable; bars fade in/out
  (`om-rise`); the analytics switch appears only once the lazy client is ready. **No skeletons anywhere**
  — panels render when data arrives (data is local-device reads, ~instant) and empty states cover the rest.

### 3.22 Figures strip — `.om-setup` (Current setup)

`device.css:63-77` + `DeviceHero.tsx:125-195`. `om-panel.is-lit` with head ("Current setup" + meta "Read from
the device"); body = `om-setup-figures` grid of N columns (inline `--cols`), each figure: `.om-label` above,
`.om-fig` value + `.om-unit`, optional `.om-meta` sub (e.g. "Stage 2 of 4", "Up to 8,000 Hz"). Under it, a
stages row: `.om-label` "DPI stages" + `om-chip` per stage (active `is-on`, `aria-current`). Collapses to 2
columns under a 560px container query.

### 3.23 Battery history chart (SVG, hand-drawn)

`device.css:84-96` + `DeviceHero.tsx:212-305`. 600×120 viewBox, area + line paths from ≤7-day localStorage
samples; guide hairlines at 50%/80%; hover/focus cursor + point; absolute tooltip pill clamped to the plot
edges; axis captions via `Intl.DateTimeFormat`. Fully keyboard-driven: focus selects the last sample,
Left/Right/Home/End move it, Escape clears, `role="status"` on the tooltip. Empty → `.om-empty`.

### 3.24 Stat tiles / theme tiles / preview launcher (settings)

- **Theme gallery** (`settings.css:8-42`, `InterfaceSettings.tsx:156-181`): `fieldset.om-theme-grid`
  `repeat(auto-fill, minmax(124px,1fr))`; each `button.om-theme-tile[data-interface-theme=<slug>]` paints a
  miniature of itself in its own theme (side rail + title line + body lines + a small sheet with accent
  chip) using that theme's derived tokens; active tile ring `inset 0 0 0 2px var(--accent)`; `aria-pressed`.
- **Preview launcher list** (`settings.css:53-64`): link-grid of dev fixtures, active outlined.

### 3.25 Misc shared helpers

`shared/social-links.tsx` (Discord/Twitter/GitHub/Star inline SVGs + `useGitHubStars` + `formatCount`),
`shared/device-images.ts` (per-device artwork + placeholder fallbacks + showcase list; artwork always
`object-fit: contain`), `shared/polling-rate.ts` (rate text/step math), `shared/profile-label.ts`,
`shared/color-math.ts` (hex/HSV/RGB conversions for the picker), `shared/ascii.ts` (field generator),
`shared/device-images.test.ts` etc. sit beside them (tests next to code is the repo norm).

---

## 4. Page compositions

### 4.1 Devices home

`DevicesHome.tsx` + `home.css`.

- **Page**: `.om-page.om-home` — grid rows `auto 1fr`, max-width 1720px (wider than other pages), gap 22px,
  bottom padding 48; the shelf centers vertically in the leftover row (`.om-home > .om-shelf
  { align-content: center }`).
- **Head**: h1 "Devices" + `.om-meta` subtitle ("Devices this browser can open. Pick one to change its
  settings." / empty-state title when none).
- **Shelf** (`.om-shelf`): a horizontal scroll track (`ul.om-shelf-track`) — CSS columns
  `minmax(280px, 330px)` per device (empty state: `minmax(300px, 420px)`), 16px gaps, `scroll-snap-type: x
  mandatory`, hidden scrollbars, `justify-content: safe center` (centers without clipping when it fits).
  Above it, absolutely-positioned prev/next icon buttons (only when overflowing, disabled at the ends);
  below, a dots row (`om-shelf-dots`: 22px hit targets over 6px pills, active pill stretches to 16px).
- **Device block** (`article.om-device-block[.is-live]`): min-height `clamp(440px, 58vh, 560px)`, radius 14,
  radial tint + `--sheen` + `--surface-1`, `--lit`; a **full-card hit button** (`om-device-block-hit`,
  z-0) makes the entire card one click target while the ⋯ menu and Add button sit above it (z-1/3); contents
  are pointer-events:none except interactive elements. Live blocks add an accent radial + inset accent ring.
  Structure top→bottom: name (16px/650, ellipsized) + status badge (live: `om-badge is-ok` + dot; else
  neutral "Not connected") + ⋯ menu; meta line (brand · mouse/keyboard · transport, " · "-joined);
  `DeviceStats` stat cluster (or the "Open it to read its settings" hint); the render
  (`om-device-block-art`, flex-1, min 210px, drop-shadowed `object-fit: contain` img, blurred elliptical
  floor shadow via `::after`, portrait artwork variant); and a full-width button strip
  (`.om-device-block-action`, `aria-hidden` — the hit button is the real control; live → primary).
  Hover lifts the render (`translateY(-4px) scale(1.02)`, `--t-slow`) and brightens the tint.
- **Add block** (`is-add`): same anatomy; art is the crossfading showcase (3.8s interval, `opacity .85`,
  grayscale .25); button = "+ Add a device" → `control.connect()` (browser/bridge device picker), busy
  label "Connecting…", primary only when it's the sole block.
- **⋯ menu**: Configure (opens overview), Remove (danger) → inline confirm card (alertdialog) →
  `control.removeAuthorizedDevice(index)`; toast "Device removed" or "Bridge devices can't be removed here".
- **Shelf mechanics** (`DevicesHome.tsx:206-305`): `ResizeObserver`+scroll measure drives
  `{index, overflow, start, end}`; initial layout scrolls the live device into view; dots and arrows jump
  by card (step = cardWidth+16); **mouse drag-to-scroll** (pointer capture after a 6px threshold, adds
  `.is-dragging` which disables snap + child pointer events, and swallows the trailing click so a drag never
  opens a device); **keyboard** Left/Right move focus between the hit buttons (direction flipped in RTL)
  and scroll the focused card into view; reduced motion swaps all `smooth` scrolling for `auto`.

### 4.2 Device dashboard (device page)

`OverviewPage.tsx` (page + Workspace) + `DeviceHero.tsx` (rail + tabs) + `device.css`.

- **Layout**: `.om-page.om-device-page` with `container: om-device / inline-size` — the device rail column
  is chosen by **container queries**, not viewport: 1 column below 760px (rail stacks above the tabs);
  `rail-w-medium` (220px) from 760px; `--rail-w` (280px) from 1000px; rail is `position: sticky; top:
  var(--page-top)` in two-column modes.
- **Rail** (`header.om-device-rail`, left): breadcrumb nav (`om-crumbs`: "Devices" button → rotated
  `ChevronRight` → device name with `aria-current="page"`; RTL mirrors the chevron), h1 device name
  (22px/600, `overflow-wrap: anywhere`), status line (`om-device-status`: ok dot + "Connected",
  `ConnectionIcon` (Bluetooth/Cable/Wifi/Usb by type) + transport text, `title` with connection detail),
  then the **hero render** — `.om-device-art`, a square (aspect 1/1, `--rail-art-stacked` 128px when
  stacked / `calc(100% - inset)` in rail mode) with the contained artwork and a graceful on-error
  placeholder swap. Unknown artwork adds a ghost button "Request artwork" linking to a GitHub discussion
  prefilled with the device name (`DeviceHero.tsx:36-41,91-96`).
- **Workspace** (right): `.om-device-workspace` grid → the `.om-tabs` well (§3.17) →
  `.om-device-body[role="tabpanel"]` fading in.
- **Tab contents** (`Workspace`, `OverviewPage.tsx:352-594`) — sections in this order:
  1. **Overview**: optional M2-NEX profile strip; `CurrentSetupPanel` (§3.22);
     `om-overview-grid` (2-col, `is-single` without battery, →1 col under 1180px viewport) holding
     `BatteryHistoryPanel` + firmware `FirmwareCard`; optional power settings-grid.
  2. **Performance** (`.performance-layout`, 260px + 1fr, sidebar unsticks under 1180px): a sticky
     `performance-sidebar` with `DeviceShowcaseSidebar` — a stage-well visual of the live render, name,
     brand, connected status, battery, and (on the buttons tab for specific mice) numbered **button
     markers** pinned to the artwork at hand-tuned coordinates — beside `.performance-main` =
     Superstrike card / ButtonMap (own chrome) then `.performance-controls.card-flow` of slotted cards
     (§3.10).
  3. **Macro / Lighting / Receiver**: `settings-grid card-flow` sections, each `role="tabpanel"` +
     `aria-labelledby`, wide-only.
  4. **Advanced**: `#pulsar-advanced` grid of cards; a `.testing-note` aside ("Device testing" caveat);
     `LogitechDetails` + `Diagnostics` (collapsible kv cards + download/capture buttons + raw
     `<pre>` read logs); MX Master settings.
  5. Empty tab → `workspace-tab-empty`.
  Every card render is `show(availability, tabs)`-gated; card order within a tab is the literal array order
  in `Workspace` (DPI first, then polling, sensor, scanning, curves, …).
- **Cards as editors**: every card is `article.setting-card[data-pending-key=…]`, `is-staged` while any of
  its keys are pending, with `setting-heading` (title + optional scope badge + right-side value/output or
  view toggle), the control body, a `setting-action` footer contrasting "Staged: X" vs "Current: Y", and a
  `setting-note` explainer. See §5.1 for the staging flow and `cards/DpiCard.tsx` for the richest example
  (stage/single view toggle, per-stage checkboxes + number inputs + per-row range sliders + X/Y link lock,
  debounced commits at 450ms / 1200ms while typing, active-stage highlight, stage color pickers).

### 4.3 Interface settings

`InterfaceSettings.tsx` + `settings.css`.

- `.om-page.om-settings` (max-width 880px). Head + a stack of `.om-panel.om-settings-group` sections —
  "one idea per block": **Appearance** (theme gallery §3.24, language picker §3.24, Animations toggle),
  **Behaviour** (Instant flash, Sounds, Advanced editors expanded, Experimental cards, Analytics — the
  analytics row appears only once the lazy client is ready), **Profile key** (read-only textarea + copy
  button with 1.5s "Copied" feedback + import textarea), **Driver previews** (dev-only link grid),
  **About** (version badge, support links row, danger "Reset interface settings").
- Rows are `.setting-row` (§3.16); toggles are the shared `SwitchButton` with the label as `aria-label`.

---

## 5. UX patterns and microinteractions

### 5.1 The staged-changes model (the core pattern)

`src/device/pending-changes.ts` + `controller.ts` + every card's `control.applyX` call.

- Editing a setting **never writes the device**. It stages a `PendingChange`:
  `{ key (dedupe id — restaging replaces), group?, label, command, progress, priority?, preview?(status),
  apply() }`.
- `preview(status)` **mirrors the staged value onto a structuredClone of the live device status**
  (`withPendingChanges`), so background polls can't snap controls back to hardware values while a change is
  unapplied — the UI shows exactly what will be flashed, not a mix.
- Changes landing in the same byte/sector/transaction share a `group`; `pendingChangeBatches()` collapses
  each group into one batch applied by its **last** member, and batches sort by `priority` (a setting that
  establishes storage for another flashes first). The pending bar's label list is the staging order
  (restaging re-inserts at the end).
- `Apply` walks the batches; `Revert` drops everything and re-reads. `pending.suppressed` hides the bar
  (e.g. while a game-profile draft is open — those edits stage into a draft that is *never* flashed;
  `stashPendingChanges`/`restorePendingChanges` swap real stage ↔ draft).
- Surface contract: bar count + labels (§2.5), per-card `is-staged` ring + `data-pending-key`, per-card
  "Staged: X / Current: Y" footer, and the **Instant flash** preference (§5.5) for users who want
  write-through behavior.

### 5.2 Optimistic-but-honest updates

Nothing lies: `StepperSlider` holds a local preview only until its async commit settles (revision-guarded),
then returns to device truth (`ui.tsx:364-383`). `SliderField` never edits optimistically. The DPI editor
commits typing on a 450ms debounce (1200ms while keys are being typed) and flushes on blur/Enter
(`DpiCard.tsx:299-314`). A failed write falls back visually because the confirmed prop never changed.
Background refreshes are reconciled through `withPendingChanges`, and "real data only" means a missing
value renders "–" or is omitted — never a placeholder.

### 5.3 Confirmation flows & destructive actions

- **Inline morph confirm**: the device ⋯ menu becomes a small `alertdialog` card with ghost Cancel +
  `is-danger-solid` Remove (§3.19). No modal for a two-step destructive action.
- **Native `window.confirm`** guards the one genuinely dangerous operation (the profile write probe that
  erase/writes flash six times) — `CaptureDialog.tsx:197-199`, with a recovery backup copied to the
  clipboard first.
- Danger buttons: text-danger `om-btn is-danger` for "Reset settings"; solid `is-danger-solid` only for the
  final destructive click. Danger menu rows tint icon + label.
- **No global undo**: `Revert` on the pending bar is the undo affordance (discard staged edits); the DPI
  editor additionally keeps a `rememberDpiStagesBeforeSingle` backup and restores it when switching back to
  the stage view (`DpiCard.tsx:158-210`) — a targeted undo.

### 5.4 Sounds

See §2.6 (toast chimes). Nothing else makes sound — no clicks, no hover sounds. Enabled by the Sounds
preference, unlocked by first gesture (autoplay policy), errors warn to console only.

### 5.5 Keyboard shortcuts (all of them)

There is no global shortcut map. Keyboard behavior is per-component and surprisingly thorough:

| Context | Keys | Source |
|---|---|---|
| Device shelf | `←/→` move focus between device cards (flipped RTL), auto-scroll into view | `DevicesHome.tsx:292-304` |
| Workspace tabs | `←/→` cycle, `Home/End` jump (roving tabindex; focus follows) | `DeviceHero.tsx:42-54` |
| Any open popover/menu/dialog | `Escape` closes + refocuses trigger | `OptionMenu`, `HelpPanel`, `BridgeStatus`, device menu, dialogs (native) |
| Dropdown list | `↑/↓` rove options, `Enter/Space` choose, `Tab` closes | `ui.tsx:259-305` |
| Battery chart | focus → last sample; `←/→/Home/End` move; `Esc` clears | `DeviceHero.tsx:266-275` |
| Number fields | `Enter` commits/blurs; DPI editor: `Enter`/blur flushes the debounce | `SliderField`, `DpiCard` |
| Custom DPI field | `Enter` apply, `Escape` cancel edit | `DpiCard.tsx:773-782` |
| Dialogs | native modal `Escape`; backdrop click closes | `WhatsNewDialog`, `CaptureDialog` |
| Buttons tab context menu | `contextmenu` suppressed inside magnetic/performance panels so right-click works for the button mapper | `OverviewPage.tsx:365-372` |

### 5.6 Focus management

- Roving tabindex on tablists; programmatic focus on tab change (`requestAnimationFrame` + selector) —
  `OverviewPage.tsx:623-629`.
- Every Escape path restores focus to the trigger (OptionMenu, Bridge popover, HelpPanel, device menu).
- Focus-visible ring on everything (`--focus`); range inputs move it to the thumb.
- Collapsed sidebar keeps labels in the a11y tree (clip pattern, §2.3) rather than unmounting them.
- A page-level `role="status" aria-live="polite"` region reads the connection/read status
  (`App.tsx:209-211`); toasts and the offline banner have their own live regions; the battery tooltip is a
  third. Banner levels pick `alert` vs `status` deliberately.

### 5.7 Loading strategy

No skeletons, no spinners except the hardware test. Rationale: data is local device reads; the lazy pages
render `Suspense fallback={null}` (first paint is the device view). Busy is expressed as disabled controls +
label swaps ("Connecting…", "Applying…"), the pending bar's `is-applying`, and `<small>` status lines
(`capture-status`, diagnostics download status — both polite live regions). "…" stands in for a value being
fetched (Bridge latest release). Empty states (§3.15) cover not-yet data.

### 5.8 Error presentation

- **Toasts are the error channel** (`toastForError`, `controller.ts:840-859`): mapped messages, `kind:
  error`, often `persistent: true`, sometimes with an action link to a workaround post; the Razer/Chrome-153
  block is `prominent` (accent ring).
- Inline: `.setting-note-warning` (warn text in cards), `.shortcut-error`, `.feedback-error` (tinted card
  in dialogs), `news-banner-warning/-critical` strips, `hardware-test-banner.fail`.
- Failed device reads leave values "–" rather than blank (`AGENTS.md` real-data rule).
- Analytics installs `error`/`unhandledrejection` hooks and forwards them (queued until the client loads).

### 5.9 Reduced motion — two systems, always paired

1. OS: `@media (prefers-reduced-motion: reduce)` — global 1ms clamp (base.css) + per-animation opt-outs
   (ascii sweep, offline banner, bridge pop, help pop, admin pulse).
2. User: the Animations preference adds `.reduce-interface-motion` on the shell with the same clamps plus
   explicit `animation:none` on the sweep, help/bridge pops, and switch/switch-row/slider transitions
   (`instrument.css:176`), and every JS-animated behavior checks `preferences.reducedMotion` for scroll
   smoothness, the showcase crossfade, and the shelf.

### 5.10 i18n

`src/i18n/index.ts` (~2,250 keys, English = source of truth, `I18nKey = keyof typeof en`) with
`locales/<code>.ts` for pt/es/fr/de/zh/ja/ko/ru/vi/ar/tr (+ extras).

- API: `t(locale, key)`, `tp(locale, key, vars)` (`{n}` interpolation), `displayText(locale, value)` (pass-
  through for dynamic/device strings), `displayTemplate`, domain helpers `connectionText`, `batteryStateText`,
  `layerLabel`. Components consume locale via `UiLocaleContext` (`shared/ui-locale.ts`) — display locale is
  inherited while device data stays untouched.
- **Lazy locale tables**: `ensureDisplayLocale(locale)` resolves the (dynamic-imported) table after first
  paint; `snapshot.localeTableRevision` bumps when it lands so memoized rows re-render off *table contents*,
  not just the code (`App.tsx:96-103`, `PendingBar.tsx:15-16`, `AppSidebar.tsx:80-82`). Switching never
  flashes English; a `openmouse-localechange` window event lets React-external bits (offline banner) refresh.
- `<html lang>` maps to BCP-47 (`pt-BR`, `zh-CN`…); `dir="rtl"` for Arabic (`App.tsx:71-96`).
- Guardrails as tests: `tr-coverage.test.ts` fails on static English JSX in app/features/shared;
  `i18n.test.ts` fails if any locale misses a key. Units/brands pass through `displayText` as code:
  `{"DPI"}` (`AGENTS.md` §Strings).

### 5.11 RTL

Logical properties everywhere (`inset-inline`, `margin-inline-start`, `border-inline-start`, `padding-inline`
…). Explicit mirror rules: ASCII field flips to the left with `scaleX(-1)`; breadcrumb and game-back
chevrons flip; switch thumb translates −16px; the switch-row ON radial gradient re-anchors to 100% 0%;
Bridge popover edge math is direction-aware; shelf arrow-key direction flips; `bdi` isolates versions.
Anything directional (per-side transforms, edge pinning) carries a `[dir="rtl"]` rule — grep shows ~8 such
rules, all listed above.

### 5.12 PWA / offline

`platform/register-sw.ts`: production-only `/sw.js` registration on window load, `registration.update()` on
every visibility change. The app is installable and fully local-first after that; the offline banner (§2.8)
announces a dropped connection; the news feed falls back to the bundled `/news.json`. Trusted Types CSP
(`platform/trusted-types.ts`) with a single identity policy for the app's own generated markup
(`batteryIconMarkup`), self-XSS console deterrence in production only (`platform/self-xss-guard.ts`).

---

## 6. Library dependencies that matter to the UI

`package.json` — the UI's dependency surface is deliberately tiny:

| Package | Version | Role in the UI |
|---|---|---|
| `preact` | ^10.29.8 | The React runtime. `vite.config.ts` aliases `react`/`react-dom` → `preact/compat`, so the whole codebase is idiomatic React (`useState`, `useSyncExternalStore`, JSX `onChange`→input) running on Preact. Any reproduction can use real React unchanged. |
| `lucide-react` | ^1.43.0 | **The only icon library.** Tree-shaken named imports, `strokeWidth` 1.8 default, `currentColor`, `size` where needed. Custom inline SVGs only for brand marks (Discord/X/GitHub) and the battery. |
| `posthog-js` | ^1.438.17 | Analytics; lazy-loaded (`module.no-external`), opt-out persisted, events queued (bounded 50, drop-oldest) until it arrives. No UI dependency beyond the settings toggle appearing late. |
| `@openmouse/protocol`, `@openmouse/keyboard-protocol` | 0.62.0 / 1.8.0 | Device drivers/HID — data layer only, no UI. |
| `typescript` ^5.8.3 / `vite` ^6.3.5 | — | Build. |

What is **not** used — and hand-rolled instead: no router (custom state, §1.1), no state library (external
store + `useSyncExternalStore`, §5.13 below), no headless UI kit (all primitives in §3 are hand-built),
no animation library (CSS keyframes + transitions only), no chart library (hand-drawn SVG), no toast
library, no CSS framework (plain CSS files imported once by `src/styles/index.css`, per-area files under
`styles/areas/`).

### 6.1 State architecture that the shell assumes (no library — this is what replaces one)

`src/device/controller.ts` is a module-level external store: `subscribe(listener)`/`getSnapshot()` with a
single `emit()`; React binds via `useSyncExternalStore` (`src/app/useControl.ts`) — full-snapshot
`useControl()` for pages, selector-level `useControlSelector(selector)` for the pending bar/toasts so they
re-render only on their slice. The snapshot (`ControlSnapshot`, `types.ts:243-368`) is one frozen-shaped
object holding devices, status, preferences, pending, toasts, workspace tab, diagnostics… Everything
mutates through `control.*` commands; no reducer library, no context for state (context is only for locale).

---

## 7. Translation guide — OpenMouse → API-testing desktop app

All suggestions (marked ⚠ = suggestion, not part of OpenMouse):

| OpenMouse concept (source) | Suggested APIWeave equivalent ⚠ | Notes |
|---|---|---|
| `AppSidebar` "Your devices" rows (`AppSidebar.tsx:66-152`) | Workflows / collections list: thumbnail/icon tile, name, sub-line = last-run status (pass/fail count or "never run"), live dot = currently running | Keep the 46px row, art tile, ellipsized name, `is-active` on the open workflow |
| DesktopPage state machine (`App.tsx:54-69`) | View state: Workflow list ↔ Canvas (device dashboard) ↔ Settings ↔ Run history; Electron can keep this in-memory or map to routes | Keep the derived-page pattern: "canvas when a workflow is open" like "dashboard when deviceView==='device'" |
| `resolvedPage` forcing settings when `interfaceSettingsOpen` | A modal-ish preferences state that overrides the page render | Mirrors APIWeave's existing settings behavior |
| Workspace tabs `overview/performance/buttons/…` (`types.ts:17-26`) | Node-type groups in an inspector: Overview / HTTP / gRPC / WebSocket / Assertions / Variables — capability-filtered like `availableWorkspaceTabs` | Tab well: 40px well + 32px keys, roving tabindex, refocus on switch |
| Device rail with hero render (`DeviceHero.tsx`) | Left rail beside canvas: workflow name, connection/env status dot, request count "figure" — or drop the hero art for a workflow mini-map | Breadcrumb "Workflows ▸ <name>" pattern maps directly |
| `.setting-card` grid per tab (`Workspace`) | Node property panels in an inspector column — one card per concern (Request, Headers, Auth, Assertions), ordered arrays like `performance` | Keep `data-pending-key`-style keys + `is-staged` ring for unsaved node edits |
| Pending bar (`PendingBar.tsx`, `pending-changes.ts`) | Unsaved-changes bar: "2 edits · Headers · Auth — Revert / Save", or a Run bar "N assertions staged — Dry-run / Run" | The staged model is the crown jewel: preview onto a cloned snapshot so polls don't snap values back; batch by group; priority order |
| Card "Staged: X / Current: Y" footers (`setting-action`) | Node panel footers comparing edited vs saved values | — |
| `StepperSlider`/`SliderField`/`RateSlider` | Timeout/retry/threshold/parallelism controls in node panels; RateSlider's bar-chart buttons suit concurrency levels | Keep commit-on-release + revision-guarded preview |
| `OptionMenu`/`Segmented`/`SwitchButton` | Method pickers (Segmented GET/POST/…), auth type (OptionMenu), toggles for follow-redirects/SSL verify | Full keyboard parity is already implemented — port it verbatim |
| Device shelf + Add block (`DevicesHome.tsx`) | Workflow home: card shelf per workflow (last status, run count, ▶ open) + "New workflow" block with crossfading example renders | Keep drag/dots/arrows/keyboard shelf mechanics for many workflows |
| ⋯-menu → inline confirm (remove device) | Workflow delete: menu morphs into alertdialog card, danger-solid confirm | — |
| News banner (`NewsBanner.tsx`) | Update-available strip above the content (app update channel), info-dismiss-forever / warning-session semantics | — |
| Offline banner (`offline-banner.ts`) | "Backend disconnected" / MCP bridge unreachable pill, React-external so it survives any renderer crash | In Electron: main-process connection state |
| HelpPanel ("AI overlay", `HelpPanel.tsx`) | Floating help/assistant launcher bottom-right with FAQ accordion + links | The `ai.*` keys show it was designed as an instant-answers panel |
| Toasts + chimes (`Toasts.tsx`, `sound-manager.ts`) | Run success/failure notifications with action link ("View run report"); persistent + prominent variants for fatal errors | Keep kind-durations (6/7/9/10s), limit 4, exit fade |
| Battery history SVG chart (`BatteryHistoryPanel`) | Run-duration / pass-rate sparkline on the workflow overview, keyboard-navigable, localStorage history | Guide hairlines + clamped tooltip pill port directly |
| `CurrentSetupPanel` figures strip | Run summary figures: requests, avg latency, pass% — label above, big tabular value, unit after, meta under | `--fs-figure` 30px tabular |
| Theme gallery tiles (`InterfaceSettings`) | Theme picker painting each tile in its own theme via `data-interface-theme` scoping | APIWeave already has DaisyUI themes — this is the same idea |
| Small-screen blocker (<900×600) | Minimum window size notice for the desktop app instead of a mobile layout | Matches Electron min-size behavior |
| `AsciiField` background motif | Optional ambient canvas identity behind the ReactFlow pane (decorative, aria-hidden, one-time sweep) | Cheap: string rows + per-row CSS delays |
| Staged game-profile draft (`gameProfileDraft`, stash/restore) | "Edit without applying" mode: draft a workflow's node changes without touching the saved graph until committed | — |
| i18n lazy tables + `localeTableRevision` | Same lazy-table + revision-bump trick for APIWeave locales to avoid English flash and memo staleness | — |

Port order that minimizes risk ⚠: (1) shell grid + sidebar + page container; (2) `controls.css` primitive
set (buttons, well/raised chrome, focus ring, inputs); (3) `ui.tsx` primitives; (4) pending-changes store +
bar; (5) toasts + banners; (6) tabs + cards + one composed page; (7) shelf + dialogs; (8) i18n/RTL pass.
Every OpenMouse primitive is token-pure and test-asserted (`visual-contract.test.ts`), so a port can diff
against the contract file rather than eyeballing.

### Appendix — hard rules the shell encodes (from `AGENTS.md` + `DESIGN.md`)

- Tokens only: no hex/rgb literals in TSX or area CSS; alpha via `-rgb` triples. Sentence case everywhere;
  no uppercase micro labels, no category overlines, no em dashes in copy.
- Real data only; unknown → omit or "–"; never placeholder numbers. Device artwork always
  `object-fit: contain`.
- Never hide a layout bug with `overflow: hidden`; pin the element box instead. Never remove a setting,
  control, link or string as a side effect of a restyle.
- One primary button per view. Every number tabular. Every control reachable by keyboard with visible
  focus; Escape closes everything. A change must look right in Emerald, Light and NieR, and mirror in Arabic.
- `body { user-select: none }` (labels never highlight while dragging controls); inputs/live regions opt back in.
