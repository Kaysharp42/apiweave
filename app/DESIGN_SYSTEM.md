# APIWeave Design System

> **Established:** 2026-02-09 (Phase 1)
> **Updated:** 2026-11-30 (new palette, DM Sans, materials, canvas accent swap)
> **Component Library:** DaisyUI 5.x (Tailwind CSS plugin) + Custom Atoms/Molecules
> **Architecture:** Atomic Design (atoms → molecules → organisms → layout → pages)
> **Language:** TypeScript (strict mode)

---

## MANDATORY Rules

### TypeScript

- ALL files MUST be `.ts` or `.tsx` — no `.js` or `.jsx`
- `tsconfig.json` strict mode enabled — `any` is forbidden
- ALL props, state, hooks, stores, API calls MUST have explicit types
- Shared types live in `src/types/` — ONE type per file, NEVER duplicate type definitions
- **ONE type per file**: Every type, interface, or union MUST be in its own file named after the type (e.g., `Workflow.ts`, `ButtonProps.ts`). Barrel export `index.ts` re-exports all types.

### DRY — Never Duplicate

- **Buttons**: always use `Button` or `IconButton` atoms
- **Panels**: always use `Panel` molecule
- **Form Fields**: always use `FormField` molecule
- **Cards**: always use `Card` molecule
- **Tabs**: always use `PanelTabs` molecule
- **Empty States**: always use `EmptyState` molecule
- **Status Badges**: always use `StatusBadge` molecule
- If a pattern appears **2+ times**, extract it into a reusable component

---

## Color Tokens

The palette is defined once. **[DESIGN.md](../DESIGN.md)** (its front matter and
§2) is the source of truth for every colour and its intent, and
`src/styles/base.css` holds the values as `--aw-*` custom properties, with a
light set under `[data-theme="apiweave"]` and a dark set under
`[data-theme="apiweave-dark"]`. `src/index.css` maps them to
Tailwind colours in its `@theme` block (`bg-primary`, `text-text-secondary`,
`border-border`, and so on) and to the two daisyUI themes. Do not copy hex
values into components or into this file; use the token names below.

| Family       | Tokens                                                                                                      | Notes                                                      |
| ------------ | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Brand        | `primary`, `primary-light`, `on-primary` (+ `--aw-primary-hover`)                                           | Green in dark, burnt orange in light. Swapped out on the canvas. |
| Selection    | `--aw-select`                                                                                               | Neutral ink for canvas selection, handles, focus, connection line. |
| Surfaces     | `surface`, `surface-raised`, `surface-overlay`, `surface-sunken`                                            | Near-black cool in dark; grey ground with white panels in light. |
| Text         | `text-primary`, `text-secondary`, `text-muted`                                                              | Each has a `-dark` counterpart for the `dark:` variant.    |
| Borders      | `border`, `border-focus`                                                                                    | Hairlines are alphas of the tint.                          |
| Status       | `status-success`, `status-error`, `status-warning`, `status-running`, `status-info`                         | Separate light and dark values.                            |
| HTTP methods | `method-get`, `method-post`, `method-put`, `method-patch`, `method-delete`, `method-head`, `method-options` | Theme-aware through `--aw-method-*`. Paired with the method label. |

**Every brand utility follows the theme.** `--color-primary` is
`var(--aw-primary)`, so `text-primary`, `bg-primary` and `bg-primary/10` read the
accent at the element they paint. That is what lets `.react-flow` swap the
accent for `--aw-select` (DESIGN.md §2, the No-Accent Canvas Rule): inside the
canvas every accent consumer draws the neutral selection ink, and green is
left meaning "passed". `status-hue.test.ts` guards the swap.

`status-running` must stay off the outcome hues. It was briefly set to the success green — a run in flight and a run that passed being "the same story at different stages" — and the result was a node that sat there green-bordered with a green spinner, indistinguishable from a pass, then flipped to a red `400`. A status colour that has to be withdrawn was never reporting. `status-hue.test.ts` guards the invariant, not the hex.

---

## Typography

One proportional family (DM Sans, variable, optical size pinned to 14) plus
JetBrains Mono for code — see DESIGN.md §3. Both are bundled
(`@fontsource-variable/dm-sans/opsz.css`, `@fontsource/jetbrains-mono`) and
imported in `src/main.tsx`.

| Role     | Font Family      | Weights       | Usage                                   |
| -------- | ---------------- | ------------- | --------------------------------------- |
| **UI**   | DM Sans Variable | 400, 500, 600 | Body, headings, labels, buttons, inputs |
| **Code** | JetBrains Mono   | 400, 500, 600 | Code blocks, JSON, URLs, monospace      |

### Size Scale

Six steps (DESIGN.md §3), and a floor: **11px is the smallest size allowed
anywhere in the app.** `index.css` clears Tailwind's own steps, so these are
the only `text-*` sizes that exist.

| Step    | Size | Line height | Tailwind       | Usage                                                   |
| ------- | ---- | ----------- | -------------- | ------------------------------------------------------- |
| Micro   | 11px | 15px        | `text-2xs`     | Floor — keyboard hints, chips, badges, node metrics     |
| Meta    | 12px | 18px        | `text-xs`      | Field labels, tabs, table headers, compact chrome       |
| Body    | 13px | 19px        | `text-body`    | Body text, controls, inputs. `body` inherits it         |
| Heading | 15px | 20px        | `text-heading` | Panel, card and dialog headings; the node title         |
| Title   | 22px | 28px        | `text-title`   | Page titles                                             |
| Figure  | 30px | 32px        | `text-figure`  | Large numerals                                          |

Code, JSON and URLs take the same steps in JetBrains Mono (`font-mono`).

- **No arbitrary font sizes and no cleared steps.** `text-[13px]`, `text-sm`,
  `text-lg` and the rest are ESLint errors (`no-restricted-syntax` in
  `eslint.config.cjs`).
- **Fluid sizes** (`clamp()`) are reserved for Display/Headline, which are
  viewport-relative by definition.

### Tailwind Classes

- Body text: `font-sans` (default)
- Headings: `font-display`
- Code: `font-mono`

---

## Spacing & Sizing

| Token                        | Value                         | Usage                                                                 |
| ---------------------------- | ----------------------------- | --------------------------------------------------------------------- |
| `--aw-top-row`               | 36px (40px on macOS)          | The shell's shared top row: sidebar head, tab bar, page drag rows, update banner (`.aw-top-row`, `index.css`) |
| `--aw-native-controls-inset` | 0, or the native controls' width + 8px on win32/linux | Right padding that keeps controls out from under min/max/close (`.aw-drag-row`, `-4`, `-6`) |
| `node-compact`               | 200px                         | Compact node width                                                    |
| `node-max`                   | 320px                         | Max node width                                                        |

### Shell geometry

Numbers the shell computes with live in TypeScript, next to what reads them:

- **`constants/SidebarNav.ts`** — `SidebarWidths` (`rail` 68, `expanded` 248), `SidebarNavItems`, and `SIDEBAR_LABEL_ID` (the `<aside>` id that names the overlay dialog).
- **`constants/CanvasChrome.ts`** — `StatusBarGeometry` (`bottom` 16, `height` 30, `gap` 8), `StatusBarClearance` (54), `RunFollowPillHeight` (33), `ToastOffsets` (`bottom` 54, `right` 56, `minimapRight` 180), the bottom-left float's floor (`CanvasFloatBottom`, 54 — the status bar's band, so the tutorial companion cannot cover it), plus the canvas corner fixtures (`CanvasCornerGutter`, `MiniMapSize`, `CanvasToolbarBand`, `CanvasControlsClearance`).
- **`electron/window_chrome.ts`** — `NATIVE_CONTROLS_HEIGHT` (36): the Windows/Linux `titleBarOverlay` height. Keep it equal to `--aw-top-row`. macOS places its traffic lights with `trafficLightPosition: { x: 12, y: 13 }` in `electron/main.ts`, in the 40px sidebar head and within the 68px rail's width (the expanded head pads its brand past them).
- **`hooks/useSidebarChrome.ts`** — `AUTO_RAIL_QUERY` (`max-width: 1023.98px`).

---

## DaisyUI Themes

Two custom themes are defined in `src/index.css` with `@plugin "daisyui/theme"`:

- `apiweave` (light): burnt-orange primary on a grey ground with white panels.
- `apiweave-dark` (dark): green primary on near-black cool surfaces.

Both take their values from the same tokens as the Tailwind colours; see
[Color Tokens](#color-tokens) and DESIGN.md.

The five interface themes (OLED, Mono, Catppuccin Frappé / Macchiato / Mocha)
do not add daisyUI themes: they keep `data-theme="apiweave-dark"` and override
the `--aw-*` palette. The daisyUI colour variables the remaining components
read (`checkbox-primary` reads `--color-primary`; `checkbox`, `collapse` and the
root ground read `--color-base-*`; the JSON viewer and daisyUI's status
utilities read `--color-success`/`-info`/`-warning`/`-error`) are pointed at the theme's own tokens by one
`:root[data-interface-theme]` rule at the end of the theme blocks in
`base.css`, so a checked box is the theme's accent rather than the dark base's
green.

In every dark-family theme `--aw-surface-float-rgb` equals the overlay step,
which is lighter than the panel. Catppuccin's panel (mantle) is darker than its
page, so a mantle float over the sidebar has nothing but its shadow to set it
apart; `theme-contrast.test.ts` fails if a float falls back to the panel.

### Theme Switching

`App.tsx` (and the pre-paint script in `index.html`) manage three attributes on
`<html>`:

1. Tailwind `dark:` class — on for every theme except light.
2. DaisyUI `data-theme` attribute — `apiweave` or `apiweave-dark`.
3. `data-interface-theme` — the five themes that layer over the dark block;
   removed for `system`, `light` and `dark`.

```tsx
// In App.tsx useEffect
document.documentElement.classList.toggle("dark", darkMode); // Tailwind
document.documentElement.setAttribute(
  "data-theme",
  darkMode ? "apiweave-dark" : "apiweave",
); // DaisyUI
document.documentElement.setAttribute("data-interface-theme", "oled"); // interface theme
```

The stored preference (`localStorage["apiweave:v1:themePreference"]`) is read by
the inline pre-paint script before the first frame, so the app never flashes the
wrong theme; the script is allowed by a sha256 hash in the CSP
(`electron/web_security.ts`).

---

## CSS Custom Properties

All design tokens are also available as CSS custom properties (defined in `src/styles/base.css`), prefixed with `--aw-`:

```css
var(--aw-surface)           /* Page background */
var(--aw-surface-raised)    /* Card/panel background */
var(--aw-text-primary)      /* Main text color */
var(--aw-border)            /* Default border color */
var(--aw-primary)           /* Brand accent — the selection ink inside .react-flow */
var(--aw-select)            /* Neutral selection ink */
var(--aw-status-success)    /* Success state */
var(--aw-transition-normal) /* 180ms on --aw-ease-chrome */
var(--aw-shadow-float)      /* The one floating-surface shadow */
var(--aw-lit)               /* A panel's lit edge */
var(--aw-well)              /* Recessed fill behind segmented controls, tabs, switches */
var(--aw-inset)             /* A well's edge */
var(--aw-radius-lg)         /* 10px — cards, menus, popovers */
```

Chrome radius: `--aw-radius-sm` 3px, `-md` 6px, `-lg` 10px, `-xl` 14px.

Node-layer only (see DESIGN.md §7):

```css
var(--aw-node-text-muted)     /* muted node content — 4.83:1, unlike --aw-text-muted */
var(--aw-node-wash)           /* state body wash — 6% in light, 0% in dark */
var(--aw-group-wash)          /* frame tint wash — 5% light/dark, 2% OLED + Catppuccin */
var(--aw-group-border-mix)    /* frame dashed-border tint — 45% light/dark/mono, 75% OLED + Catppuccin; selected +35, max 100% */
var(--aw-group-tint-violet)   /* violet frame tint — branch edge, Catppuccin mauve */
var(--aw-radius-node)         /* 14px — the node slab */
var(--aw-shadow-node-raised)  /* lit edge: ring + 1–2px contact shadow, no drop */
var(--aw-edge-idle)           /* idle edge stroke — 3:1 on the canvas ground */
var(--aw-glow-running)        /* amber state ring + halo */
var(--aw-ease-out)            /* cubic-bezier(0.16, 1, 0.3, 1) */
var(--aw-dur-settle)          /* 600ms — success glow fade-out */
```

These properties automatically switch values between light and dark themes.

---

## Shadows

| Token                  | Usage                                                                |
| ---------------------- | -------------------------------------------------------------------- |
| `shadow-lit`           | A panel's lit edge (`--aw-lit`). Panels and cards at rest            |
| `shadow-inset`         | A well's recessed edge (`--aw-inset`)                                |
| `shadow-overlay`       | A control lifted under the pointer. Not a floating surface           |
| `shadow-btn`           | A raised control's edge (`--aw-shadow-btn`), with `bg-btn`           |
| `shadow-key`           | A key in a well (`--aw-shadow-key`), with `bg-key`                   |
| `shadow-primary`       | A filled button's inset top highlight (`--aw-shadow-primary`)        |
| `shadow-float`         | Menus, popovers, dialogs, toasts, with `bg-surface-float`. `shadow-modal`/`-popover` alias it |
| `shadow-node`          | Legacy node shadow — still used outside the node shell               |
| `shadow-node-raised`   | The node slab's lit edge: hairline ring + 1–2px contact shadow, no drop. Carried at rest |
| `shadow-glow-running`  | Running state ring + halo (amber). State signal only                 |
| `shadow-glow-error`    | Error state ring + halo (red). Persists until the node re-runs        |
| `shadow-glow-warning`  | Warning / retry state ring + halo                                    |
| `shadow-glow-success`  | Success ring + halo — only during the 600ms settle                   |
| `shadow-glow-select`   | Selection ring (neutral `--aw-select`). Composes with any state glow  |

Glow tokens are `color-mix`ed from the `--aw-status-*` tokens they name, so the palette stays single-sourced. They apply to non-idle or selected **nodes** only — never to chrome, never to an idle node. See DESIGN.md §7.

---

## Animations

| Token                    | Usage                                                          |
| ------------------------ | -------------------------------------------------------------- |
| `animate-node-breathe`   | Running node glow layer — 2.4s, `opacity` .55→1, infinite      |
| `animate-node-settle`    | Success glow fade-out — 600ms, `opacity` 1→0, once             |
| `animate-rail-sweep`     | Indeterminate progress rail — 1.4s, `transform`, infinite      |
| `animate-edge-fill`      | Head of an edge traversal — 700ms, `offset-distance`, once     |
| `animate-strip-enter`    | Run strip appearing — 260ms, `opacity` + `translateY`          |
| `--aw-ease-out`          | `cubic-bezier(0.16, 1, 0.3, 1)` — enter, expand                |
| `--aw-ease-in`           | `cubic-bezier(0.7, 0, 0.84, 0)` — exit, collapse               |
| `--aw-ease-standard`     | `cubic-bezier(0.4, 0, 0.2, 1)` — hover, color                  |
| `--aw-ease-travel`       | `cubic-bezier(0.45, 0.05, 0.3, 1)` — edge traversal            |
| `--aw-dur-instant`       | 100ms — press feedback                                         |
| `--aw-dur-fast`          | 180ms — hover, focus, color                                    |
| `--aw-dur-normal`        | 260ms — run strip enter, expand                                |
| `--aw-dur-settle`        | 600ms — success glow fade-out                                  |
| `--aw-dur-edge-fill`     | 700ms — edge traversal, source→target (see note below)         |
| `--aw-ease-chrome`       | `cubic-bezier(0.2, 0.7, 0.2, 1)` — all chrome motion           |
| `--aw-transition-normal` | 180ms on the chrome curve — the shorthand for a `transition` property; utilities use `duration-chrome-* ease-chrome` |

`animate-pulse-border` is **retired.** It animated `border-color` in a loop, which forces a repaint per frame on every visible node. The running state is now a border color crossfade plus `animate-node-breathe` on a dedicated glow layer.

`--aw-dur-edge-fill` is the one token the app writes at runtime. The canvas does not mirror a run, it plays it back (`utils/runChoreography.ts`): a node cannot light up until the traversal into it has landed, and a node that lit up stays lit for `NODE_DWELL_MS`. A run whose nodes answer in 200ms would otherwise emit running and done inside one frame, leaving several 700ms traversals overlapping at unrelated positions, arriving at nodes that finished long ago. Because the playback trails the run, its tempo compresses as the backlog builds — down to a 240ms floor, never below, or a traversal stops reading as travel. `useRunChoreography` publishes the tempo in force onto `:root` so the CSS reveal and the scheduler always mean the same number. Never hardcode the duration in JS: read the token.

---

## Component Inventory

### Atoms

| Component    | File                   | Purpose                                                                                                                  |
| ------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `Button`     | `atoms/Button.tsx`     | `primary` (filled), `secondary` (raised plate), `ghost` × intent × size (24/28/32/38px). Supports `loading`, `icon`, `fullWidth`, `disabled`. |
| `IconButton` | `atoms/IconButton.tsx` | Icon-only square (24/30/32/38px), ghost by default, with optional tooltip. Supports `size`, `variant`, `disabled`.         |
| `Input`      | `atoms/Input.tsx`      | Text field in the well look (`fieldClasses.ts`), with label, helper text and error; `variant="bare"` shows the well only on hover or focus and draws no ring (the modal focuses it as it opens). A disabled field keeps its value in secondary ink instead of being dimmed to half. |
| `TextArea`   | `atoms/TextArea.tsx`   | Multi-line field in the same look, with optional auto-resize and `variant="bare"` (the well lights on hover or focus, no resting plate — used by the canvas note). Its own error/helper message carries an id the field points at with `aria-describedby`. |
| `Select`     | `atoms/Select.tsx`     | Native `<select>` in the field look, for plain form fields.                                                              |
| `Badge`      | `atoms/Badge.tsx`      | Flat 3px chip: `variant` (default/secondary/outline/ghost/primary/success/error/warning/running/info), `size` (xs/sm/md/lg). A status tone writes in its hue on a 10% wash of it and clears 4.5:1 there in every theme. |
| `Toggle`     | `atoms/Toggle.tsx`     | The switch: a checkbox announced as `role="switch"`, drawn as a 36×20 well track with a key thumb. In a `FormField` with an error the track takes the error edge, like a text field. |
| `Spinner`    | `atoms/Spinner.tsx`    | Indeterminate progress in secondary ink, `size` (xs/sm/md/lg).                                                           |
| `Skeleton`   | `atoms/Skeleton.tsx`   | Loading placeholder with `variant` (text/circle/rect).                                                                   |
| `Divider`    | `atoms/Divider.tsx`    | Horizontal/vertical divider line.                                                                                        |
| `Tooltip`    | `atoms/Tooltip.tsx`    | Hover/focus tooltip on Floating UI.                                                                                      |
| `Backdrop`   | `atoms/Backdrop.tsx`   | The veil behind every dialog, inside its `Dialog`. Fades with it and dims the native window controls while mounted. `Scrim` is the same veil for the Ctrl+B sidebar overlay, which is not a `Dialog`. |
| `AsciiField` | `atoms/AsciiField.tsx` | Decorative canvas of accent glyphs glowing in from the host's top-right corner (algorithm in `utils/asciiField.ts`). One 520ms sweep-in (again on a theme change), then static; painted in place under reduced motion. `aria-hidden`, no pointer events. Page routes only, through `PageRouteFrame`. Never on the ReactFlow canvas. |
| `ThemePreview` | `atoms/ThemePreview.tsx` | One theme painted as a text-free miniature of the app: a sidebar whose active row carries the accent, and a sunken canvas with a floating toolbar (its Run button is the only other accent) over a three-node graph whose status dots show the theme's success, error and running hues. The canvas itself carries no accent. Drawn only in `--aw-*` utilities. The picture carries the theme's `data-theme`/`data-interface-theme` on its own subtree, so it looks the same under any page theme; `system` renders a light half and a dark half. `aria-hidden`. |

### Molecules

| Component             | File                                | Purpose                                                                                                                     |
| --------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `Panel`               | `molecules/Panel.tsx`               | Panel shell (lit plate, 14px) with `title`, `icon`, `collapsible`, `headerActions`, `children`, `footer`; `header` replaces the whole title row (title optional); `docked` for the shell. |
| `PanelTabs`           | `molecules/PanelTabs.tsx`           | Tab strip in a well, active tab a key. Props: `tabs: { key, icon, label, badge }[]`, `activeTab`, `onTabChange`, `textOnly` (labels only, tighter padding — the right panel's strip at its 280px minimum). |
| `Segmented`           | `molecules/Segmented.tsx`           | One value out of a few: a well of `aria-pressed` segments. Props: `options`, `value`, `onChange`, `ariaLabel`, `size`, `mono`. |
| `ButtonSelect`        | `ButtonSelect.tsx`                  | Option menu on Headless UI Listbox: opaque raised trigger, floating list. `buttonClass` adds extras (mono, min width) only. `disabled` and `loading` block the list (`loading` swaps the chevron for a spinner and sets `aria-busy`); a truncated option keeps its full name in a native tooltip. `action` pins one command under the options. |
| `FormField`           | `molecules/FormField.tsx`           | Reusable form field wrapper with `label`, `hint`, `error`, `required`, `children`. Hands its id and hint/error id to the control it wraps (`FieldControlContext`), so `Input`, `TextArea`, `Select` and `Toggle` are named by the label. With an `error`, the control that took the id also gets `aria-invalid` and the red error edge, whether the error came from the field or the control's own `error` prop (an explicit `aria-invalid` wins, for the edge too). Only the first control registered takes the id (ids stay unique); further controls under one field need their own `aria-label`. |
| `SettingRow`          | `molecules/SettingRow.tsx`          | A labelled control on one settings row: `title`, `description`, `icon`, `control`, `block`, `disabled`. The caller names the control (`ButtonSelect label`, `Segmented ariaLabel`). A disabled row never dims its text and does not disable `control` for you: pass `disabled` to the control, the only thing that reads as disabled; the row takes a not-allowed cursor. |
| `ThemeGallery`        | `molecules/ThemeGallery.tsx`        | Settings › Appearance's single-choice theme gallery: eight `ThemePreview` tiles in a `radiogroup` named "Theme", one tab stop on the chosen tile, arrows that move and select (with wrap) and Space to choose. The selected `ring-2 ring-(--aw-primary)`, focus outline and captions sit in the page's scope on the tile element; only the preview inside carries the tile's theme. |
| `SwitchRow`           | `molecules/SwitchRow.tsx`           | A settings row whose control is a `Toggle`; the whole row is the hit target (`onChange` receives the next value). `bare` keeps the old dialog-form look: no row padding, hover or row-click. Disabled dims only the switch: the text keeps full contrast and the row has no hover or row-click. |
| `RowList`             | `molecules/RowList.tsx`             | Hairline-divided `<ul>` for `ListRow`s inside a `Card flush`; optional `ariaLabel` and an `empty` slot. |
| `ListRow`             | `molecules/ListRow.tsx`             | 44px list row: leading glyph, title, badges, meta, trailing value, hover/focus-revealed actions. `onSelect` makes the main area a real button (`selected` → `aria-current`); actions stay outside it, and stay visible while an `ActionMenu` inside them is open. |
| `KeyValueList`        | `molecules/KeyValueList.tsx`        | Label/value `<dl>`: `inline` (key left, value right) or `stacked`; mono, break-all and a per-row action slot. A missing value renders an en dash. |
| `Notice`              | `molecules/Notice.tsx`              | Inline message: `error` (always an alert), `warning`, `info` or `success` (silent unless `live`; success only for an outcome the user just caused), optional title, dismiss button and action. |
| `FigureStrip`         | `molecules/FigureStrip.tsx`         | Run summaries as 30px tabular figures: 2–4 equal columns (2 under a 560px container query), optional unit, meta and tone. |
| `ActionMenu`          | `molecules/ActionMenu.tsx`          | A button that opens a list of actions on Headless UI `Menu`: icon trigger or `text`, `label` names trigger and list, destructive rows in `status-error`, separators. |
| `Card`                | `molecules/Card.tsx`                | Reusable card with `title`, `description`, `icon`, `headerActions`, `collapsible`, `flush` (edge-to-edge rows), `footer` (hairline action strip), `headingLevel` (2 default, 3 in a modal), `children`. |
| `Modal`               | `molecules/Modal.tsx`               | Shared modal shell with Headless UI Dialog. Sizes: `sm`, `md`, `lg`, `xl`, `fullscreen`.                                    |
| `ConfirmDialog`       | `molecules/ConfirmDialog.tsx`       | Confirmation dialog with `title`, `message`, `confirmLabel`, `intent`.                                                      |
| `PromptDialog`        | `molecules/PromptDialog.tsx`        | Text input prompt dialog with `title`, `message`, `placeholder`, `submitLabel`. `completeReferences` suggests `{{…}}` names. |
| `EmptyState`          | `molecules/EmptyState.tsx`          | Reusable empty state with `icon`, `title`, `description`, `action`.                                                         |
| `ShortcutHints`       | `molecules/ShortcutHints.tsx`       | Row of everyday shortcut key hints (New, Cycle, Close, Shortcuts).                                                         |
| `BrowserScreenshot`   | `molecules/BrowserScreenshot.tsx`   | A browser step's screenshot, loaded from the run's artifacts; used by the result pane (`expandable`: opens full size) and the expanded canvas node. |
| `FilmCanvas`          | `molecules/FilmCanvas.tsx`          | A run film's frame at one moment, drawn by `utils/drawFilm.ts` at the size it is shown: a browser step in a browser window with its address and pointer, a request as one card beside its checks, and a first and last card that give the result. Its colours are `FILM_STYLE` in `utils/filmStyle.ts`, the dark theme's values, in every theme: a saved video must look the same whoever saves it. They are the only colours written outside the tokens. |
| `FilmScrubber`        | `molecules/FilmScrubber.tsx`        | The film's position: a native range slider with a mark at each step, red and taller for a failed one. |
| `FilmTransport`       | `molecules/FilmTransport.tsx`       | The film's play, step, time and speed controls. Play takes the focus as it appears. |
| `SaveFilmButton`      | `molecules/SaveFilmButton.tsx`      | **Save video**, and **Cancel saving** with its progress while the file is being made. |
| `SearchInput`         | `molecules/SearchInput.tsx`         | Search input with icon and clear button.                                                                                    |
| `BeautifyButton`      | `molecules/BeautifyButton.tsx`      | Format-JSON icon button (`value`, `onChange`). `size` defaults to `sm` (30px) for chrome; a node passes `xs`.                |
| `KeyValueEditor`      | `molecules/KeyValueEditor.tsx`      | Key-value pair editor for headers, query params, etc.                                                                       |
| `StatusBadge`         | `molecules/StatusBadge.tsx`         | Unified status chip for runs, nodes, etc. Plain text, not a live region: the status bar holds the app's only one. Its label clears 4.5:1 on its own 10% wash in every theme. |

### Organisms

| Component               | File                                  | Purpose                                                                                |
| ----------------------- | ------------------------------------- | -------------------------------------------------------------------------------------- |
| `CanvasToolbar`         | `organisms/CanvasToolbar.tsx`         | Floating horizontal toolbar for the workflow canvas. Uses `Button`/`IconButton` atoms. |
| `RunsPanel`             | `RunsPanel.tsx`                       | The right panel's Runs tab: the run list, then a drill-in run view with **All runs** back. A row select asks the canvas to load that run; a live run owns the canvas, so a past run is shown with a notice instead. |
| `RunHistoryList`        | `organisms/RunHistoryList.tsx`        | The Runs tab's list: count line, `ListRow`s with status, age, meta and actions, paging, and the loading/error/empty states. Its `@container` moves the status badge into the meta line under 480px. |
| `RunTimeline`           | `organisms/RunTimeline.tsx`           | One run's run view: `FigureStrip`, secrets used, and the waterfall (two lines under a 480px container, the single-line layout above it) with the selected row's detail card. A row click frames its node on the canvas. |
| `RunFilmDialog`         | `organisms/RunFilmDialog.tsx`         | **Watch** for one finished run or project run: loads its film and holds `RunFilmPlayer` (picture, slider, play, step, speed, **Show on canvas**, **Save video**). A project run gets `ProjectFilmPlayer`, which adds `ProjectFilmOptions` (title, workflow picker) above it. |
| `TabBar`                | `organisms/TabBar.tsx`                | Workspace tab strip with scroll overflow, context menu, close buttons.                 |
| `KeyboardShortcutsHelp` | `organisms/KeyboardShortcutsHelp.tsx` | Modal displaying all keyboard shortcuts. Uses DaisyUI `kbd` elements.                  |
| `AboutDialog`           | `organisms/AboutDialog.tsx`           | Modal shell around `AboutContent`; opened from the sidebar footer's version entry and the command palette. |
| `AboutContent`          | `organisms/AboutContent.tsx`          | The app's self-description (versions, platform, data folder, links, credits), shared by the dialog and Settings › About. `showHeader` (default true) hides the logo and name for the settings card, which already carries the title; the version line stays. |
| `AboutSettingsPanel`    | `organisms/AboutSettingsPanel.tsx`    | Settings › About card: `AboutContent` plus Copy diagnostics.                            |
| `StorageSettingsPanel`  | `organisms/StorageSettingsPanel.tsx`  | Settings › Storage: a Limits card of `SettingRow` + `ButtonSelect` (a lower limit asks before it deletes) and a Space used card with one confirmed delete per kind of data, plus Compact now. |
| `WebInterfaceSettingsPanel` | `organisms/WebInterfaceSettingsPanel.tsx` | Settings › Web interface card: the switch, the address with Copy, a notice when it moved, and Open in browser. |
| `AppearanceSettingsPanel` | `organisms/AppearanceSettingsPanel.tsx` | Settings › Appearance card: the `ThemeGallery` — eight tiles that paint themselves (Follow system split half light, half dark; Light, Dark, OLED, Mono and the three Catppuccin themes), the same choice the sidebar footer's theme menu offers. |

### Layout

| Component       | File                       | Purpose                                                    |
| --------------- | -------------------------- | ---------------------------------------------------------- |
| `MainLayout`     | `layout/MainLayout.tsx`     | Top-level shell: `SidebarDock` beside the agent\|canvas `Allotment` (never keyed), the main column with the kept-mounted canvas and `StatusBar`. Picks `CompactShell` or `DesktopSplit` in JS. |
| `SidebarDock`    | `layout/SidebarDock.tsx`    | The sidebar over its 248/68px slot: at the slot's width, opened by hovering the rail (`useSidebarPeek`), or the temporary overlay, a modal dialog with a Headless UI `FocusTrap` while open. |
| `Sidebar`        | `layout/Sidebar.tsx`        | Head, nav, section list (expanded only), footer; 248px column or 68px rail. |
| `SidebarHead`    | `layout/SidebarHead.tsx`    | Sidebar top row (`--aw-top-row`): window drag region and brand; the brand hides in the macOS rail under the traffic lights. |
| `SidebarNav`     | `layout/SidebarNav.tsx`     | Workflows, Projects, Agents, Settings rows (lit plate + accent icon when active; tooltips in the rail) and the collapse control. |
| `SidebarHeader`  | `layout/SidebarHeader.tsx`  | Sidebar section head: workspace switcher, create/import actions, search. |
| `OrgWorkspaceSwitcher` / `WorkspaceRailButton` | `organisms/` | The workspace button, expanded and rail; violet off the main branch. Both only open the switcher. |
| `WorkspaceSwitcherHost`  | `organisms/WorkspaceSwitcherHost.tsx`  | The workspace and branch menu and its dialogs, mounted once by the shell. |
| `SidebarFooter`  | `layout/SidebarFooter.tsx`  | Sidebar foot: version entry → About, Tutorials, theme menu, git account, git sync; one icon column in the rail. |
| `StatusBar`      | `layout/StatusBar.tsx`      | Display-only float, bottom centre of the main column: run state (the live region) and, on the canvas only, save state ("Saving…" / "Save failed" / "Unsaved changes" / "Saved"). |
| `PageColumn`     | `layout/PageColumn.tsx`     | Every page route's layout: one `--aw-top-row` drag row (`head`), then a centred 1160px column or 880px with `size="narrow"` (`fill` for pages that manage their own scroll: the column adds no padding, and each scroller that reaches the window floor opts into the 64px status-bar clearance with the `aw-page-scroll` class). |
| `PageTitle`      | `layout/PageTitle.tsx`      | A page's title block (icon, 22px semibold title, subtitle, `meta` line, actions) inside `PageColumn`, under the drag row. |
| `PageRouteFrame` | `layout/PageRouteFrame.tsx` | The opaque surface a page route paints over the kept-mounted canvas; mounts `AsciiField` behind it and a drag-surface lazy fallback. |
| `TitleBar`       | `layout/TitleBar.tsx`       | Standalone drag bar for routes outside the shell (404, setup); stands down while the shell owns the chrome (`shellOwnsChrome`). |
| `Workspace`      | `layout/Workspace.tsx`      | Main workspace area with tabs, canvas, side panels.        |

Removed in Phase 3: `MainHeader` (top bar), `AppNavBar` (the separate nav rail; now `SidebarNav`), `organisms/WorkspacePageHeader` (now `PageColumn` + `PageTitle`), and `contexts/CanvasSurfaceContext` (now `stores/CanvasSurfaceStore`).

Removed in Phase 4, slice 0: `molecules/ToggleSetting` (now `SwitchRow`).
Removed in Phase 4, slice K: `layout/MainFooter` (the version/About entry moved to `SidebarFooter` and Settings › About).

### Nodes (ReactFlow)

| Component         | File                            | Purpose                                                        |
| ----------------- | ------------------------------- | -------------------------------------------------------------- |
| `BaseNode`        | `atoms/flow/BaseNode.tsx`       | Shared node shell: neutral key tile in a well, no kind hue or idle glyph, lit slab, full-strength selection ring. The header puts the title and its chips on one wrapping line (a chip shows whole or is hidden), then the status glyph, ⋯ and chevron; the glyph's wrapper carries `data-node-affordance` and there is none at idle. Its ⋯ button appears on hover, focus, selection or an open menu, and both it and right-click open the shared `ContextMenu`, rendered by the canvas from the store. |
| `NodeChip`        | `atoms/flow/NodeChip.tsx`       | Flat 11px chip on a node: `tone` is `neutral` by default; a status tone only for a run outcome (the assertion `N failed` / `2/2`) or a warning (browser "needs secret"). The HTTP schema warning is an icon-only button, not a chip, because a hidden chip that is a control would still be a tab stop. In the header a chip is shown whole or not at all; plain text is its own `title`. |
| `NodeRunLine` / `NodeRunLineText` | `types/NodeRunLine.ts`, `atoms/flow/NodeRunLineText.tsx` | One `NodeRunLine` as type: plain code (mono, first word weight 500), `figure` (`200 OK`), `argumentFigure` (`waits 1.5s`) or `prose` (sentences in DM Sans). `tone="rest"` keeps the first word in ink and sets the remainder one step quieter. |
| `NodeField`       | `atoms/flow/NodeField.tsx`      | Label, control and validation message. With an `error`, the child whose `id` matches `htmlFor` gets `aria-invalid` and an appended `aria-describedby`; the children are cloned, so the control never remounts. |
| `NodeRunStrip`    | `atoms/flow/NodeRunStrip.tsx`   | The run strip: the activity line while running or the result line when finished, a progress rail while running, and the metrics row. Callers pass only cells with a value, so an empty row is never rendered. |
| `SocketLabel`     | `atoms/flow/SocketLabel.tsx`    | A socket's name on a key plate, rendered as a child of the Handle and revealed by hovering or focusing that socket. |
| `NodeHandle`      | `atoms/flow/NodeHandle.tsx`     | Typed connection handle (8px socket, 20px pseudo-element hit area, optional label). |
| `OpenNodeEditorButton` | `atoms/flow/OpenNodeEditorButton.tsx` | Opens the node modal: a ghost `Button` by default, or a bare `frame` around arbitrary content (the browser screenshot). |
| `ChapterCard`     | `nodes/ChapterCard.tsx`         | A folded chapter on the Map, drawn by `GroupNode`. Status styles come from `constants/NodeStatusStyles.ts`, shared with `BaseNode`. |
| `LayoutMenu`      | `molecules/LayoutMenu.tsx`      | The wand control and its menu of layouts (**Rows**, **Map**, **Line**); names and icons in `constants/CanvasLayouts.ts`. |
| `RunMiniMap`      | `components/RunMiniMap.tsx`     | The canvas minimap, forked from ReactFlow's: state-only node paint through an inline `style.fill` (a presentation attribute loses to the stylesheet), frozen while the run camera moves. |
| `HTTPRequestNode` | `nodes/HTTPRequestNode.tsx`     | HTTP request node with method, URL, headers, body, extractors. |
| `AssertionNode`   | `nodes/AssertionNode.tsx`       | Assertion node for response validation. Its outcome comes from the run's `executionResult.assertions`, read through `utils/assertionEvaluations.ts` (shared with `NodeModal`) and dropped when the configured rules no longer match it. |
| `DelayNode`       | `nodes/DelayNode.tsx`           | Delay node for timing control.                                 |
| `MergeNode`       | `nodes/MergeNode.tsx`           | Merge node for parallel branch synchronization.                |
| `CallWorkflowNode`| `nodes/CallWorkflowNode.tsx`    | Invokes another workflow as a step.                            |
| `StartNode`       | `nodes/StartNode.tsx`           | Workflow start node.                                           |
| `EndNode`         | `nodes/EndNode.tsx`             | Workflow end node.                                             |

`ASSERTION_SOURCES` (`constants/assertionSources.ts`) is the one list the assertion add form and the in-place editor both render (`value`, `label`), so the templates they name cannot drift apart.

### Hooks

| Hook                   | File                            | Purpose                                          |
| ---------------------- | ------------------------------- | ------------------------------------------------ |
| `useKeyboardShortcuts` | `hooks/useKeyboardShortcuts.ts` | Global keyboard shortcut bindings (one document `keydown` listener). |
| `useWorkflowPolling`   | `hooks/useWorkflowPolling.ts`   | Workflow run polling with adaptive intervals.    |
| `useCanvasDrop`        | `hooks/useCanvasDrop.ts`        | Canvas drag-and-drop handling.                   |
| `useAutoSave`          | `hooks/useAutoSave.ts`          | Auto-save behavior with debounce.                |

### Accessibility Enhancements

- `role="toolbar"` on `CanvasToolbar`
- `role="main" aria-label="Workflow canvas"` on `WorkflowCanvas`
- `role="complementary" aria-label="Sidebar"` on `Sidebar`
- `aria-label="Main navigation"` on the `SidebarNav` nav element
- `role="dialog"` + `aria-modal` + focus trap on the sidebar overlay, named by the sidebar's `<aside>` (`aria-labelledby`), only while it is open; Escape closes it but not a menu or prompt portalled from inside it (`e2e/sidebar-overlay.spec.ts`)
- `role="status"` on the status bar's run segment only; the save state is not announced (it flips on every edit)
- `aria-hidden="true"` and no pointer events on `AsciiField`
- `aria-hidden="true"` on decorative `Skeleton` elements
- All interactive buttons have explicit `title` attributes
- Focus management in modals via Headless UI

### Phase 10 Verification Baseline

- `npm run lint`, `npx tsc --noEmit`, `npm run build`, and `npm test` pass as of 2026-05-16.
- `app/src` contains only TypeScript source and test files (`.ts`/`.tsx`); legacy `.js` tests were migrated to `.ts`.
- Production `console.log`/`console.info` statements are not allowed in `app/src`; use `console.warn`/`console.error` only for actionable diagnostics.
- Light/dark mode coverage is enforced through tokenized Tailwind classes and `dark:` variants, with page landmarks verified for keyboard and screen-reader navigation.
- Responsive behavior relies on the split-pane layout (`Allotment`), flexible panel widths, and overflow-safe canvas/workspace containers rather than fixed viewport assumptions.

---

## File Structure

```text
app/
├── tsconfig.json              — TypeScript strict mode configuration
├── postcss.config.js          — @tailwindcss/postcss
├── vite.config.js             — Vite build configuration
├── index.html                 — Renderer entry document (fonts are bundled via @fontsource)
├── src/
│   ├── types/
│   │   ├── index.ts           — Barrel export (re-exports all types)
│   │   ├── Workflow.ts        — Workflow interface
│   │   ├── WorkflowNode.ts    — WorkflowNode interface
│   │   ├── ButtonVariant.ts   — ButtonVariant union type
│   │   ├── ButtonProps.ts     — ButtonProps interface
│   │   └── ...                — One file per type/interface
│   ├── index.css              — Tailwind 4 @theme tokens, daisyUI themes, ReactFlow overrides
│   ├── main.tsx               — App entry point
│   ├── App.tsx                — Root component with theme switching
│   ├── styles/
│   │   └── base.css           — CSS custom properties, global resets, scrollbar styling
│   └── components/
│       ├── atoms/
│       │   ├── Button.tsx         — Primary/secondary/ghost button
│       │   ├── IconButton.tsx     — Icon-only button
│       │   ├── Input.tsx          — Text input
│       │   ├── TextArea.tsx       — Multi-line input
│       │   ├── Badge.tsx          — Status badge
│       │   ├── Toggle.tsx         — Toggle switch
│       │   ├── Spinner.tsx        — Loading spinner
│       │   ├── Skeleton.tsx       — Loading placeholder
│       │   ├── Divider.tsx        — Divider line
│       │   ├── Tooltip.tsx        — Tooltip wrapper
│       │   ├── Backdrop.tsx       — Dialog backdrop; dims the native window controls
│       │   ├── AsciiField.tsx     — Decorative glyph field behind page routes
│       │   ├── flow/
│       │   │   ├── BaseNode.tsx       — Shared node shell; ⋯ and right-click open the shared ContextMenu
│       │   │   └── NodeHandle.tsx     — Connection handle
│       │   └── index.ts           — Barrel exports
│       ├── molecules/
│       │   ├── Panel.tsx          — Reusable panel shell
│       │   ├── PanelTabs.tsx      — Reusable tab bar
│       │   ├── FormField.tsx      — Reusable form field
│       │   ├── Card.tsx           — Reusable card
│       │   ├── Modal.tsx          — Modal shell
│       │   ├── ConfirmDialog.tsx  — Confirmation dialog
│       │   ├── PromptDialog.tsx   — Text prompt dialog
│       │   ├── EmptyState.tsx     — Empty state
│       │   ├── SearchInput.tsx    — Search input
│       │   ├── KeyValueEditor.tsx — Key-value editor
│       │   ├── StatusBadge.tsx    — Status indicator
│       │   └── index.ts           — Barrel exports
│       ├── organisms/
│       │   ├── CanvasToolbar.tsx        — Canvas floating toolbar
│       │   ├── TabBar.tsx               — Workspace tab strip
│       │   ├── KeyboardShortcutsHelp.tsx — Shortcut help modal
│       │   └── index.ts                 — Barrel exports
│       ├── layout/
│       │   ├── MainLayout.tsx     — Top-level layout
│       │   ├── SidebarDock.tsx    — Sidebar slot or modal overlay
│       │   ├── Sidebar.tsx        — Nav, list and footer; 248/68
│       │   ├── SidebarHead.tsx    — Drag region and brand
│       │   ├── SidebarNav.tsx     — Global navigation
│       │   ├── SidebarHeader.tsx  — Workspace, actions and search
│       │   ├── SidebarFooter.tsx  — Sidebar foot (version/About, git, theme, tutorials)
│       │   ├── StatusBar.tsx      — Floating run/save status
│       │   ├── PageColumn.tsx     — Page drag row + 1160px column
│       │   ├── PageTitle.tsx      — Page title block
│       │   ├── PageRouteFrame.tsx — Page surface over the canvas; ASCII field
│       │   ├── TitleBar.tsx       — Drag bar outside the shell (404, setup)
│       │   └── Workspace.tsx      — Main workspace area
│       └── nodes/
│           ├── HTTPRequestNode.tsx — HTTP request node
│           ├── AssertionNode.tsx   — Assertion node
│           ├── DelayNode.tsx       — Delay node
│           ├── MergeNode.tsx       — Merge node
│           ├── StartNode.tsx       — Start node
│           └── EndNode.tsx         — End node
```

---

## Full Redesign Contract

> **Status:** Being rolled out in layers (2026-12-01). Palette, fonts, chrome motion, radius tokens, the canvas accent swap, the type scale, the primitives and the shell are landed; the extra themes and the pages and long tail are in progress. DESIGN.md is the target.
> **Scope:** Intent, rules, and constraints for the redesign.

This contract is the single source of truth for all redesign decisions. Any deviation requires explicit amendment.

---

### 1. Palette Intent

- **Follow the OS by default, light and dark both complete** — `system` is the
  default preference; light is a full theme with its own accent, not an
  inversion, and five interface themes (OLED, Mono, Catppuccin) layer over the
  dark block.
- **Near-black cool surfaces** in dark; a soft grey ground with white panels in light.
- **One accent per theme** — green in dark, burnt orange in light. Never on the canvas, where `--aw-select` replaces it.
- **Semantic status colors** — success, error, warning, running, and info must be distinguishable by users with color-vision deficiencies (never rely on hue alone).

**Token rules:**

- `text-primary` keeps at least 4.5:1 contrast against `surface` in both themes.
- `border` is a hairline tint that stays visible in both themes without being visually heavy.

---

### 2. Typography

- **DM Sans** — the one family for all UI and display text (body, headings, labels, buttons, inputs), bundled with the app, optical size pinned to 14.
- **JetBrains Mono** — the dedicated monospace font for code blocks, JSON, URLs, and any monospace context, also bundled.
- **Size scale:** 11/12/13/15/22/30 (DESIGN.md §3) — see [Size Scale](#size-scale) above. No uppercase, no positive tracking, `tabular-nums` on numbers.
- **Weight scale:**
  - `regular`: 400
  - `medium`: 500
  - `semibold`: 600
- **Line-height scale:**
  - `tight`: 1.25 (headings, badges)
  - `normal`: 1.5 (body text)
  - `relaxed`: 1.625 (long-form, descriptions)

**Tailwind mapping:**

- `font-sans` → DM Sans Variable
- `font-display` → DM Sans Variable (unified with sans)
- `font-mono` → JetBrains Mono

---

### 3. Density Rules

- **Compact data-dense workspace** — this is a developer-productivity tool; whitespace is intentional but never wasteful.
- **Spacing scale (rem-based, 4px base):**
  - `space-0`: 0
  - `space-1`: 0.25rem (4px)
  - `space-2`: 0.5rem (8px)
  - `space-3`: 0.75rem (12px)
  - `space-4`: 1rem (16px)
  - `space-5`: 1.25rem (20px)
  - `space-6`: 1.5rem (24px)
  - `space-8`: 2rem (32px)
  - `space-10`: 2.5rem (40px)
  - `space-12`: 3rem (48px)
- **Atom padding/margin:** 8px–12px internal padding for buttons, inputs, badges.
- **Molecule padding/margin:** 12px–16px internal padding for cards, panels, form fields.
- **Organism padding/margin:** 16px–24px internal padding for modals, slide panels, toolbars.
- **Layout gaps:** none between the sidebar and the agent|canvas split (a hairline edge separates them); 16px inside workspace panels; page routes put their content in `PageColumn`'s 1160px column with 24px sides.

---

### 4. Responsive Rules

- **Mobile-first** — base styles target the smallest breakpoint; enhancements scale up.
- **Verification widths:** every layout change must be verified at exactly these viewport widths:
  - **375px** — small mobile (iPhone SE / mini)
  - **768px** — tablet / large mobile
  - **1024px** — small desktop / large tablet
  - **1440px** — standard desktop
- **No horizontal scroll at any width** — overflow must be handled via truncation, scrollable containers, or responsive reflow.
- **Sidebar behavior:** 248px expanded or the 68px icon rail, by preference, at 1024px and wider. Below 1024px (`AUTO_RAIL_QUERY` in `hooks/useSidebarChrome.ts`) it is always the rail and the preference is left as it is; below 768px `CompactShell` replaces `DesktopSplit` and the rail stays. In the rail, a click on Workflows, Projects or Agents opens the sidebar as a temporary modal overlay, and so does Ctrl+B below 1024px (on a wider window Ctrl+B toggles the preference instead). It is never fully hidden: there is no hamburger.
- **Canvas behavior:** maintains minimum usable node size (200px compact / 320px max) across all breakpoints; zoom controls adapt.

---

### 5. Elevation/Shadow Scale

Elevation is binary: on the page (lit edge) or floating (one shadow). Values are per theme in `src/styles/base.css`.

| Level      | Token               | Usage                                         |
| ---------- | ------------------- | --------------------------------------------- |
| **Lit**    | `--aw-lit`          | Panels, cards, sidebar                        |
| **Well**   | `--aw-well` + `--aw-inset` | Segmented controls, tab strips, switches, inputs |
| **Raised** | `--aw-btn` + `--aw-shadow-btn` | Secondary buttons, select triggers   |
| **Key**    | `--aw-key` + `--aw-shadow-key` | Selected segment, active tab, switch thumb |
| **Lifted** | `--aw-shadow-overlay` | A control under the pointer                 |
| **Float**  | `--aw-surface-float` + `--aw-shadow-float` | Menus, popovers, dialogs, toasts |

- A float's hover is the `bg-float-hover` utility: it layers the tint over the
  float's opaque fill. `bg-surface-hover` is translucent, so over a float it
  replaces the material instead of tinting it and reads as no change in dark.
- No `backdrop-filter` anywhere.

---

### 6. Radius Scale

**Chrome scale** — four values:

| CSS property      | Value  | Consumed by                                    |
| ----------------- | ------ | ---------------------------------------------- |
| `--aw-radius-sm`  | 3px    | Chips, badges, keyboard hints; ReactFlow controls, minimap |
| `--aw-radius-md`  | 6px    | Buttons, inputs, menu items, segments; `.aw-focus-ring` |
| `--aw-radius-lg`  | 10px   | Cards, menus, popovers                         |
| `--aw-radius-xl`  | 14px   | Panels, dialogs                                |

Chrome reads this scale explicitly: `rounded-(--aw-radius-sm|md|lg|xl)`, and `rounded-full` for pills and dots. Tailwind's stock `rounded-xs`…`rounded-xl` are deliberately left at Tailwind's own values rather than retargeted, so a stock radius in chrome is a leftover, not a token. Migrate it by role: chips and keyboard hints → `-sm`, controls and rows → `-md`, cards, menus and popovers → `-lg`, panels and dialogs → `-xl`.

**Node scale** — the canvas only. A separate family, wired to Tailwind, so the chrome scale above never has to move:

| Class              | Property                 | Value  | Usage                                       |
| ------------------ | ------------------------ | ------ | ------------------------------------------- |
| `rounded-node`     | `--aw-radius-node`       | 14px   | The node slab                               |
| `rounded-node-tile`| `--aw-radius-node-tile`  | 6px    | The 28px icon tile                          |
| `rounded-node-ctl` | `--aw-radius-node-ctl`   | 6px    | Method select, URL input, node menu items   |
| `rounded-node-chip`| `--aw-radius-node-chip`  | 3px    | Count badges, type chips, socket labels     |
| `rounded-node-rail`| `--aw-radius-node-rail`  | 9999px | Progress rail, status dot, midpoint circles |

The node family is additive and scoped by name; using `rounded-node*` outside `components/nodes/` or `components/atoms/flow/` is a doctrine violation. See DESIGN.md §7.

---

### 7. Motion/Transition Rules

| Token    | Duration | Easing      | Usage                                                                   |
| -------- | -------- | ----------- | ----------------------------------------------------------------------- |
| `fast`   | 120ms    | `--aw-ease-chrome` | Micro-interactions: button hovers, icon swaps, focus shifts      |
| `normal` | 180ms    | `--aw-ease-chrome` | Standard transitions: tab switches, menus, theme toggle          |
| `slow`   | 260ms    | `--aw-ease-chrome` | Layout shifts: sidebar collapse, card expand, dialog enter/exit  |

- **All chrome transitions use one decelerating curve**, `cubic-bezier(0.2, 0.7, 0.2, 1)`.
- **`prefers-reduced-motion` fallback:** when the user has requested reduced motion, ALL nonessential animations are disabled. Essential feedback (focus rings, status changes) remain instant (0ms). No animated skeletons, no pulsing borders, no entrance animations.

#### Node layer motion

The canvas uses the four-step easing/duration set in the Animations table above rather than the three `ease-in-out` steps. Motion there is a state report, not a flourish — see DESIGN.md §7.

- **Only `transform`, `opacity`, and `box-shadow` on a dedicated layer animate.** Never `width`, `height`, `top`, `left`, or `border-color` in a loop.
- **The running breathe oscillates the opacity of a dedicated glow layer**, never `box-shadow` on the node itself. Animating `box-shadow` forces a repaint per frame on every visible node. The layer is a positioned sibling of the node slab rather than a pseudo-element, because the slab clips its own overflow and would otherwise cut the halo off.
- **The travelling edge dot is a `<circle>` with `offset-path`** — one GPU-composited element per active edge. Never animate `stroke-dashoffset` across every edge; that repaints the whole SVG layer each frame.
- **Exits run at ~65% of their enter duration.**
- **Every looping animation is gated behind `prefers-reduced-motion`.** Under reduced motion the running state is a solid amber border, a static glow, and a static spinner glyph. Every state stays fully legible from color, glyph, and copy — nothing depends on motion to be readable.

---

### 8. Focus Ring Rules

- **2px ring/outline** — all interactive elements (buttons, inputs, links, checkboxes, radio buttons, tabs, nodes) must show a visible focus indicator.
- **Visible in both themes** — the ring is `--aw-primary`, which follows the theme's accent in the chrome and is the neutral selection ink on the canvas. The canonical classes are `focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)`; ESLint rejects the legacy `focus:ring-*` spelling.
- **Contrast requirements:** focus rings and non-text UI elements (icons, borders, checkboxes) must achieve at least **3:1** contrast against adjacent colors.
- **`focus-visible` preferred over `focus`** — focus styles should only appear on keyboard navigation, not on mouse click.
- **Outline offset:** 2px from the element edge.
- **Border radius:** focus ring respects the element's border radius (sm/md/lg/xl/full).
- **Never remove focus indicators** — `outline: none` without a replacement is forbidden.

---

### 9. Status/Method Visualization

- **Multi-channel encoding** — success, error, warning, running, and info states must be legible without color. Combine:
  1. **Color** (semantic token)
  2. **Icon** (Lucide icon, distinct per status)
  3. **Text label** (where space permits)
  4. **Border/background shift** (subtle tint on container)
- **Never color alone** — a status indicator that relies solely on hue fails WCAG 1.4.1 (Use of Color).
- **Never motion alone, either** — a state that is only distinguishable while it is animating is not distinguishable in a screenshot, under `prefers-reduced-motion`, or by a user who looked away. This is why `running` is amber and `success` is green: they differ by hue in a still frame.
- **One fact, one rendering.** Multi-channel means the status survives the loss of any one channel — not that it is drawn three separate times. On the node layer, a status badge *and* a colored dot *and* an icon is redundancy, not accessibility: a node renders one 16px status affordance, plus the border and glow that state implies. Elsewhere, `StatusBadge` remains the single renderer.
- **HTTP methods** use distinct colors (the theme-aware `method-*` tokens) plus the method name: GET green, POST blue, PUT amber, PATCH violet, DELETE red, HEAD teal, OPTIONS violet. The values are in DESIGN.md.

---

### 10. Icon Rules

- **Lucide is the default icon set** — all UI icons MUST come from `lucide-react`. No exceptions.
- **No emoji as UI icons** — emojis (`🎨`, `🚀`, `⚙️`, etc.) are forbidden in any interface element. Use SVG icons exclusively.
- **Icon size scale:**
  - `xs`: 12px (inline with text, compact tables)
  - `sm`: 16px (buttons, badges, inline actions)
  - `md`: 20px (panel headers, form fields, navigation)
  - `lg`: 24px (empty states, feature illustrations)
  - `xl`: 32px (hero sections, large empty states)
- **Consistent viewBox:** all Lucide icons use 24×24 viewBox; scale via CSS `width`/`height` or Tailwind `w-*`/`h-*` classes.
- **Icon + text pairings:** always include `gap-2` (8px) between icon and label; vertically center with `items-center`.

---

### 11. Selected/Error/Running States

For chrome (panels, cards, list rows, form fields):

- **Selected state** — a lit plate (`surface-raised` + `--aw-lit`) with ink text and an accent icon; no ring, no elevation change.
- **Error state** — 2px ring using `status-error` at 50% opacity; background tint using `status-error` at 5–10% opacity; icon change to `XCircle` or `AlertTriangle`; text label includes the error message.
- **Running state** — `status-running` border; icon shows `Loader2` with `animate-spin`; text label shows "Running…" or a progress indicator.

#### Node layer state table

The canvas states are defined once, in `BaseNode`'s `statusConfig`. Border alpha and glow are the primary channels; the affordance glyph is the accessible one.

| State                 | Border                     | Glow                                               | Affordance             | Body                        |
| --------------------- | -------------------------- | -------------------------------------------------- | ---------------------- | --------------------------- |
| `idle`                | transparent (lit edge)     | none                                               | none                   | rest line                   |
| `running`             | `--aw-status-running` @70% | `glow-running` + `animate-node-breathe`            | spinner, amber         | activity + rail + metrics when measured |
| `success`             | `--aw-status-success` @40% | `glow-success`, settles to none over 600ms         | check, green           | result summary + metrics when measured |
| `error`               | `--aw-status-error` @70%   | `glow-error`, **persists**                         | ✗, red                 | error summary + metrics when measured |
| `warning` / retry     | `--aw-status-warning` @70% | `glow-warning`                                     | ⟳, amber               | reason + metrics when measured |
| `skipped`             | `--aw-border`              | none                                               | `–` dash, muted        | `skipped`, muted            |
| `selected` (any)      | + `glow-select` ring       | composes with the state glow                       | unchanged              | unchanged                   |

- **`skipped` never renders a check.** It is a real state with its own affordance, not a success with a caveat.
- **Success settles, failure persists.** The success glow runs `animate-node-settle` once and is removed; the error glow holds. On a finished canvas the only lit thing is what failed.
- **An idle node carries no glow, no ring, no status glyph and no animation** — only its lit slab (`shadow-node-raised`). This bounds glow cost by run concurrency rather than node count.
- **Frames and edges:** the frame wash and border mix (tokens above), the untaken assertion branch, the selected edge and the delete key are specified in `DESIGN.md` §5 (Nodes, Connections). `CustomEdge` decides an untaken branch by the source handle (`fail` after a pass, `pass` after a failure), because the runner leaves the untaken target idle.
- **A field inside a well** takes the raised plate (`--aw-surface-raised`) in dark themes, so it is not a second recess in a row (the assertion add form, the HTTP extractor form).

---

### 12. Forbidden Patterns

The following patterns are **explicitly forbidden** in the redesign and in all future code:

1. **No hardcoded hex/rgb in components** — all colors MUST reference design tokens (`colors.primary`, `var(--aw-*)`, Tailwind semantic classes). Token-definition files (`base.css`, `src/index.css`) are the only exceptions.
2. **No `any` type** — TypeScript strict mode is non-negotiable. Every variable, prop, hook, and API response must have an explicit type.
3. **No extra save buttons** — all state changes trigger the 700ms debounced auto-save via `useAutoSave`. The one toolbar **Save** button and `Ctrl+S` flush it immediately; any other "Save" or "Apply" button is forbidden.
4. **No WorkflowContext bypass** — all canvas state (nodes, edges, variables, settings, extractors) MUST flow through `WorkflowContext`. Direct mutation of ReactFlow internals or local state that shadows workflow state is forbidden.
5. **No emoji UI icons** — see Icon Rules above. Emojis are not accessible, not scalable, and not theme-aware.
6. **No color-only status** — status indicators MUST stay legible without hue, via a distinct glyph and (where space permits) a text label. Equally: **no motion-only status** — a state that reads only while animating is invisible in a still frame and under `prefers-reduced-motion`.
7. **No raw duplicated styled patterns where atoms/molecules exist** — if a `Button`, `IconButton`, `Panel`, `FormField`, `Card`, `StatusBadge`, or `EmptyState` already exists, you MUST use it. Copy-pasting styled `div` soup is forbidden.
8. **No landing-page horizontal journey patterns in the app shell** — the app is a dense workspace, not a marketing page. Avoid full-width hero sections, scroll-jacking, or parallax inside the application chrome.
9. **No arbitrary magic numbers** — spacing, sizing, colors, shadows, and radii MUST use design tokens. Values like `margin: 13px`, `padding: 7px`, or `border-radius: 6px` (when not `radius-md`) are forbidden.
10. **No inline font-family declarations** — use `font-sans`, `font-display`, `font-mono` Tailwind classes exclusively.

---

## Usage Guidelines

1. **Prefer Tailwind utility classes** for component styling
2. **Use DaisyUI component classes** (`btn`, `badge`, `modal`, etc.) only when custom atoms don't cover the use case
3. **Use design tokens** (Tailwind `colors.primary`, `colors.surface`, etc.) instead of raw hex values
4. **Use CSS custom properties** (`var(--aw-*)`) only when raw CSS is needed (e.g., inline styles, ReactFlow edge colors)
5. **Themes**: Use the token classes, which follow every theme. Reach for `dark:` only where no token fits, and never hardcode a theme's colors in a component
6. **Fonts**: Use `font-sans` (default), `font-display` (headings), `font-mono` (code) — never inline font-family
7. **Keyboard shortcuts**: Bind via `useKeyboardShortcuts` hook — never use raw `addEventListener('keydown')` in components
8. **Loading states**: Use `Skeleton` atom for content placeholders, `Spinner` atom for action-in-progress indicators
9. **Console logging**: Strip all `console.log` from production paths. Guard necessary debug output behind `import.meta.env.DEV`
10. **TypeScript**: All components must have explicit types. No `any`. Use shared types from `src/types/`
11. **DRY**: If a pattern appears 2+ times, extract it into a reusable component
12. **Atomic Design**: Put components in the correct layer — atoms have no business logic, molecules compose atoms, organisms compose molecules

---

## Button System Reference

### Variants

| Variant     | Description         | Usage                    |
| ----------- | ------------------- | ------------------------ |
| `primary`   | Filled with shadow  | Main actions, CTAs       |
| `secondary` | Outlined with tint  | Secondary actions        |
| `ghost`     | Minimal, hover only | Tertiary actions, inline |

### Intents

| Intent    | Color          | Usage                       |
| --------- | -------------- | --------------------------- |
| `default` | Accent on `primary`, ink otherwise | Standard actions |
| `success` | Green          | Create, save, confirm       |
| `error`   | Red            | Delete, cancel, destructive |
| `warning` | Yellow/amber   | Caution actions             |
| `info`    | Blue           | Informational actions       |

### Sizes

| Size | Usage                               |
| ---- | ----------------------------------- |
| `xs` | Icon-only buttons, inline actions   |
| `sm` | Small inline buttons, table actions |
| `md` | Standard buttons, form actions      |
| `lg` | Large CTA buttons, hero actions     |

### Examples

```tsx
// Primary action button
<Button variant="primary" intent="success" size="md" onClick={handleSave}>
  Save
</Button>

// Icon-only button with tooltip
<IconButton icon={Save} tooltip="Save workflow" onClick={handleSave} />

// Ghost button for secondary actions
<Button variant="ghost" size="sm" onClick={handleCancel}>
  Cancel
</Button>

// Loading state
<Button variant="primary" loading={isSaving} onClick={handleSave}>
  {isSaving ? 'Saving...' : 'Save'}
</Button>
```

---

## Panel System Reference

### Panel

```tsx
<Panel
  title="Variables"
  icon={Package}
  collapsible
  defaultExpanded
  headerActions={
    <Button variant="ghost" size="xs">
      Clear All
    </Button>
  }
>
  <PanelTabs
    tabs={[
      { key: "variables", icon: Package, label: "Variables" },
      { key: "functions", icon: Sparkles, label: "Functions" },
    ]}
    activeTab={activeTab}
    onTabChange={setActiveTab}
  />
  <div className="p-4">{/* content */}</div>
</Panel>
```

### FormField

```tsx
<FormField
  label="URL"
  hint="Supports variables: {{prev.response.body.id}}"
  error={errors.url}
>
  <Input
    type="text"
    value={url}
    onChange={setUrl}
    placeholder="https://api.example.com"
  />
</FormField>
```

### Card

```tsx
<Card title="Configuration" icon={Settings} collapsible>
  <FormField label="Timeout">
    <Input type="number" value={timeout} onChange={setTimeout} />
  </FormField>
</Card>
```
