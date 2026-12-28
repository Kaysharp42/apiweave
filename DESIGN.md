---
name: APIWeave
description: "Visual API Test Workflow Builder — product UI for a developer tool"
colors:
  # Follows the OS by default; dark and light are both full themes. The five
  # interface themes layer over the dark block.
  primary: "#5dde89"
  primary-hover: "#7de5a1"
  on-primary: "#07160e"
  primary-light-theme: "#903e14"
  primary-hover-light-theme: "#7f3712"
  on-primary-light-theme: "#ffffff"
  select: "#d6e4f0"
  select-light-theme: "#45484e"
  surface: "#0c0d0f"
  surface-raised: "#141618"
  surface-overlay: "#1b1e21"
  surface-sunken: "#08090a"
  surface-light-theme: "#f2f2ef"
  surface-raised-light-theme: "#ffffff"
  surface-overlay-light-theme: "#ecece8"
  surface-sunken-light-theme: "#f2f2ef"
  tint: "rgb(214 228 240)"
  tint-light-theme: "rgb(30 30 24)"
  text-primary: "#eef0f2"
  text-primary-light-theme: "#17181a"
  status-success: "#5dde89"
  status-error: "#ff6b6b"
  status-warning: "#f2b84b"
  status-running: "#facc15"
  status-info: "#67d8ff"
  status-success-light-theme: "#16803c"
  status-error-light-theme: "#c42b33"
  status-warning-light-theme: "#8a5a00"
  status-running-light-theme: "#a16207"
  status-info-light-theme: "#0b6fa4"
typography:
  sans:
    fontFamily: "DM Sans Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontVariationSettings: "'opsz' 14"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
  scale:
    micro: "11px"
    meta: "12px"
    body: "13px"
    heading: "15px"
    title: "22px"
    figure: "30px"
rounded:
  sm: "3px"
  md: "6px"
  lg: "10px"
  xl: "14px"
motion:
  ease: "cubic-bezier(0.2, 0.7, 0.2, 1)"
  fast: "120ms"
  normal: "180ms"
  slow: "260ms"
layout:
  sidebar: "248px expanded / 68px rail"
  content: "1160px max, centred, on page routes"
---

<!-- markdownlint-disable-next-line MD025 -->
# Design System: APIWeave

> **Migration status.** The look below is rolled out across the app. Landed:
> palette and theme values, fonts, chrome motion, radius tokens, the canvas
> accent swap, the type scale (§3), the primitives (§4–§5), the shell (§5 Shell
> and navigation), the seven themes (§2 Themes), the pages and long tail —
> settings, environments, secrets, version history, projects, tutorials, run
> views, the node modal and the right panel — and **Phase 5**, which brought the
> same materials onto the nodes, handles, edges and canvas fixtures (§5 Nodes,
> §5 Connections, §7). The website and marketing media are separate phases.
> Where this document and the code disagree, the code is mid-migration and this
> document is the target.

## 1. Overview

Creative North Star: **"The Instrument Panel"**

APIWeave is a developer tool for building and running visual API test
workflows. It should feel like a well-made piece of hardware software: dark,
quiet, precise, and lit from within. Surfaces are near-black with a faint cool
cast; panels sit on the page as lit plates rather than floating cards; one
luminous accent marks what you can act on; numbers line up.

The interface is still a workbench — nothing decorative on the table — but
the materials are deliberate: a panel has an edge you can see because light
catches it, a control sits in a recessed well, and only things that truly
float (menus, dialogs, toasts) cast a shadow.

**Key characteristics:**

- **Follows the OS by default** (`system`), with complete light and dark
  themes plus five interface themes. Every value is per theme.
- **One tint, many alphas.** Neutral roles are alphas of one per-theme tint.
- **Lit, not lifted.** Panels get a 1px lit edge; only floating surfaces cast
  a shadow, and all of them cast the same one.
- **One family.** DM Sans for everything proportional, JetBrains Mono for code.
- **Small, precise type.** A 13px body, tabular figures, no uppercase, no
  positive tracking.
- **One motion curve** at three speeds.
- **Green means passed — on the canvas, only that.** The chrome accent is
  swapped out on the canvas (§2 Named Rules).
- **State-rich semantics** — every interactive element defines default, hover,
  focus, active, disabled, loading, and error.

## 2. Colors

`app/src/styles/base.css` is the only file where a colour value is written
down. `app/src/index.css` maps it into Tailwind (`@theme inline`) and mirrors
it into the two daisyUI theme blocks (which cannot read variables — change
both together). `app/electron/window_chrome.ts` mirrors the surfaces for the
native window frame.

### Primary

- **Accent** (`--aw-primary`): `#5dde89` green in dark, `#903e14` burnt orange
  in light. A green dark enough to be read as text on a light ground would be
  a different, muddier green, so light gets its own accent rather than a
  compromised one. Used for primary buttons, active navigation, switches and
  selected segments, focus rings, links — in the chrome.
- **Accent hover** (`--aw-primary-hover`): `#7de5a1` dark / `#7f3712` light.
- **On-accent** (`--aw-on-primary`): `#07160e` on the dark green, `#ffffff` on
  the light orange. Never white on the green.
- **Selection ink** (`--aw-select`): `#d6e4f0` dark / `#45484e` light. A
  neutral, high-contrast ink with no hue. What the canvas uses instead of the
  accent.

### Neutral

**One tint, the alphas, four surfaces.** A theme owns one ink tint
(`--aw-tint-rgb`), three alpha scalars (`--aw-a-border`, `--aw-a-secondary`,
`--aw-a-muted`), and four surface channel triples. Every quiet neutral role
— hairline borders, secondary text, muted text, scrollbar thumbs — is an alpha
of the tint, so a theme cannot grow a parallel palette that drifts.

| Role | Dark | Light |
|---|---|---|
| Tint | `214 228 240` (cool near-white) | `30 30 24` (neutral near-black) |
| Page `--aw-surface` | `#0c0d0f` | `#f2f2ef` |
| Panel `--aw-surface-raised` | `#141618` | `#ffffff` |
| Hover / floating `--aw-surface-overlay` | `#1b1e21` | `#ecece8` |
| Canvas `--aw-surface-sunken` | `#08090a` | `#f2f2ef` |
| Hairline (tint at) | 11% | 13% |

Light is a soft grey ground with white panels on it; the panels are what is
brightest, the page recedes. Dark steps up from the canvas (darkest) through
the page to the panels and the floating layer.

### Text

- **Ink** (`--aw-text-primary`): `#eef0f2` / `#17181a`. Its own value per theme,
  a touch more neutral than the tint.
- **Secondary** (tint at 75% dark / 82% light): labels, descriptions,
  metadata. Carries content, so it holds the 4.5:1 floor (≈8:1 here).
- **Muted** (tint at 54% / 55%): placeholders, hints, disabled copy. Clears
  3:1 and, in light, deliberately stays under 4.5:1 — never content. The node
  layer reads muted *content*, so it uses `--aw-node-text-muted` instead.
- **Enforcement:** `src/styles/__tests__/theme-contrast.test.ts` computes every
  text/surface pair in every theme from `base.css`;
  `src/components/__tests__/node-layer-contrast.test.ts` applies the node
  floors. Retune a value and run them.

### Themes

Seven themes, chosen from Settings › Appearance or the sidebar footer's theme
menu:
**Follow system** (the default — the OS light/dark setting), **Light**,
**Dark**, **OLED**, **Mono**, and **Catppuccin Frappé / Macchiato / Mocha**.

- `light` is the base block (`:root`); every other theme is a full palette
  layered over the dark block. `.dark` therefore stays on for all six, which is
  what the 1,900 `dark:` utilities, sonner and the daisyUI dark theme key off
  (invariant 12).
- The five interface themes add `data-interface-theme="…"` on `<html>` and
  declare only the palette — tint, shade, surfaces, ink, accent, status and
  method colours. Materials, scrollbars, the quiet text roles and the glows are
  expressed through `--aw-tint-rgb`, `--aw-shade-rgb` and the alpha scalars, so
  they re-derive per theme instead of being restated five times.
- Two Catppuccin accents and one error were lifted in HSL lightness only (hue
  and saturation untouched) to clear the accent-on-its-own-wash floor; the
  per-theme amounts are recorded in `base.css`. OLED and Mono use the neutral
  `#eeeeee` / `#f1f1f3` accent their spec calls for, with a dimmer neutral for
  the canvas selection ink so the accent is never the selection colour.
- In Catppuccin the panel (mantle) is darker than the page (base), so the
  float is the overlay step — the tint above the page, as in Dark — never the
  mantle, which made a menu over the sidebar the sidebar's own colour. The
  spec's surface-0 is not used: the accent on its own wash, and Frappé's error,
  fall under 4.5:1 on it.
- `AsciiField` watches `data-interface-theme` alongside `class` and
  `data-theme`, so switching between two dark themes replays its sweep in the
  new accent.
- `index.html` paints the stored theme before the first frame (inline script,
  allowed by a CSP hash), and `electron/window_chrome.ts` mirrors each theme's
  page/panel/ink onto the native window frame.
- The Settings › Appearance gallery paints each theme in its own tile: the
  tile's preview carries `data-theme` — plus `data-interface-theme` for the
  five layered themes — on its own subtree, so its colour utilities resolve
  from that theme's `--aw-*` values whatever the page is set to. Only the
  caption and the selected ring follow the page, so the ring is the app's
  accent, never the tile's.

### Semantic Status

| Status | Dark | Light | Meaning |
|---|---|---|---|
| Success | `#5dde89` | `#16803c` | Passed assertions, completed runs |
| Error | `#ff6b6b` | `#c42b33` | Failures, destructive actions |
| Warning | `#f2b84b` | `#8a5a00` | Caution, degraded state |
| Running | `#facc15` | `#a16207` | In flight. Amber, never an outcome's hue |
| Info | `#67d8ff` | `#0b6fa4` | Informational |

Running is the one state whose outcome is not known, so it never borrows an
outcome's colour (`status-hue.test.ts`). All status colours are paired with a
distinct glyph and, where space permits, a label — never hue alone.

### HTTP Method Colors

The status family: GET green, POST info blue, PUT warning amber, DELETE error
red, PATCH and OPTIONS violet (`#a78bfa` / `#6d28d9`), HEAD teal. Theme-aware
through `--aw-method-*`.

### Named Rules

**The No-Accent Canvas Rule.** In dark, the accent and success are the same
green. In the chrome that is one colour with one voice. On the canvas, green
must mean *passed* and nothing else, so `.react-flow` redeclares
`--aw-primary` (and `-light`, `-hover`) as `--aw-select`: the selection box,
selected-node ring, handles on approach, the live connection line, focus
outlines, links and primary buttons inside nodes all draw in the neutral
selection ink. Tokens composed at `:root` (`--aw-glow-select`) cannot see that swap and
name `--aw-select` directly.
Guarded by `status-hue.test.ts`.

**The One Voice Rule.** The accent marks what you can act on or what is
current — a primary button, the active nav item, an on switch, the selected
segment, focus. It is never a background wash, a gradient, or decoration.

**The Status-Only Saturation Rule.** Saturated colours other than the accent
are reserved for status and HTTP methods. On Home that means a passed run is a
green bar, check or "Passed" everywhere it is drawn (strip, chart, step track,
sparkline), a failure red and a slowdown amber, so a healthy workspace reads
green at a glance; the rest of the page stays neutral. On the canvas, method hues are not
used at rest (the method is a word); status hues appear only for run state,
outcome chips, the assertion sockets and a warning for a problem a run will
hit (a missing-secret chip, a drifted-schema glyph).

**The Off-Main Violet Rule.** Violet (`--aw-branch-edge`) means "not on the
main branch". Off main, the workspace button (and its rail form) takes a violet
outline and branch name, and the switcher menu marks branches the same way.
Nothing else in the window changes: no bar, frame, marks or status label.

## 3. Typography

**Proportional:** DM Sans (variable, `@fontsource-variable/dm-sans`, OFL-1.1),
weight axis 100–1000, optical size pinned to 14 (`font-variation-settings:
"opsz" 14`) so every size shares one drawing. `font-synthesis: none` — no faux
bold or italic.
**Code:** JetBrains Mono (`@fontsource/jetbrains-mono`, OFL-1.1), 400–600.

Both are bundled through Vite and served from `app://local`; the app makes no
third-party font request.

### Size scale

| Step | Size | Utility | Use |
|---|---|---|---|
| Micro | 11px | `text-2xs` | Keyboard hints, chips, node metrics, crumbs. The floor |
| Meta | 12px | `text-xs` | Labels, secondary rows, field labels, tabs |
| Body | 13px | `text-body` | Body text, controls, table content |
| Heading | 15px | `text-heading` | Panel, card and dialog headings |
| Title | 22px | `text-title` | Page titles |
| Figure | 30px | `text-figure` | Large numerals (run totals, timings) |

Weights: 400 body, 500 labels and controls, 600 headings and titles.
Tracking is `0` or slightly negative on titles (−0.01em); **never positive,
never uppercase.** Numbers that change or align — durations, counts, sizes,
status codes — use `tabular-nums`.

**Enforced.** These six are the whole scale: `index.css` clears Tailwind's own
steps (`--text-*: initial`), so `text-sm`, `text-lg` and the rest render
nothing, and ESLint (`app/eslint.config.cjs`) rejects them as well as any
arbitrary `text-[Npx]`. Body text inherits 13px / 1.45 from `body`.

### Named Rules

**The One-Family Rule.** DM Sans is the only proportional face. No display or
serif faces.

**The Type Floor Rule.** 11px is the smallest size in the app.

**The Quiet Case Rule.** No uppercase labels, no tracked-out eyebrows. Hierarchy
comes from size and weight.

## 4. Elevation & Materials

Separation comes from **light, not lift.** A panel is an opaque plate whose
edge catches light; a well is recessed; only floating surfaces cast a shadow.
There is no backdrop blur anywhere in the app.

### Material vocabulary

- **Lit edge** (`--aw-lit`, `shadow-lit`): dark — an inset 1px top highlight
  plus an inset hairline ring; light — a hairline ring plus a 2px soft drop.
  Every panel and card carries it at rest; the sidebar, docked into the
  shell, does not. Replaces the stand-alone 1px border on panels.
- **Well** (`--aw-well` fill + `--aw-inset` edge, `shadow-inset`): the
  recessed track behind segmented controls, tab strips and switches.
- **Raised control** (`--aw-btn` + `--aw-shadow-btn`, `bg-btn shadow-btn`):
  a secondary button's plate and a select trigger; hover steps to
  `--aw-btn-hover`. In dark the fill carries a faint top-lit gradient and a
  tint over the opaque float surface — the lightest ground — so the plate
  stays above a page, a card or a dialog and nothing shows through it.
- **Key** (`--aw-key` + `--aw-shadow-key`, `bg-key shadow-key`): the raised
  thing that sits in a well — the selected segment, the active tab, a switch
  thumb.
- **Primary highlight** (`--aw-shadow-primary`): the inset top highlight on a
  filled button.
- **Glint** (`--aw-glint`, `bg-glint`): the faint wash under a ghost control.
- **Float** (`--aw-surface-float` fill + `--aw-shadow-float`;
  `--aw-shadow-modal` and `--aw-shadow-popover` alias the shadow): menus,
  popovers, dialogs, slide-overs, tooltips, toasts. Opaque — white in light,
  the overlay step in dark — with no border. One material for everything
  that floats — elevation is binary. A row under the pointer inside a float
  or a list steps up with `bg-surface-hover` (the tint at 8%).

### Node Layer Vocabulary

- **Node Raised** (`--aw-shadow-node-raised`): the lit edge composed at node
  scale — in dark an inset top highlight plus a hairline ring and a 1–2px
  contact shadow; in light a hairline ring plus that contact shadow. No
  blurred drop. Every node at rest.
- **Glow** (`--aw-glow-running` / `-error` / `-warning` / `-success` /
  `-select`): a 1px coloured ring plus a halo, mixed from the status token it
  names (`-select` from `--aw-select`). A state signal, never decoration.

### Named Rules

**The Binary Elevation Rule.** A surface is either on the page (lit edge, no
shadow) or floating (float shadow). Nothing in between, no stacking tiers.

## 5. Components

### Radius

`--aw-radius-sm` 3px (chips, badges, keyboard hints) · `--aw-radius-md` 6px
(buttons, inputs, menu items, segments) · `--aw-radius-lg` 10px (cards,
popovers, menus) · `--aw-radius-xl` 14px (panels, dialogs, the node slab).
Four values; nothing else. The node family follows the same steps under its
own names: slab 14, icon tile and control 6, chip 3, rail round.

### Buttons

- **Shape:** 6px radius, 32px default height (24/28/32/38), 13px/500 label,
  8px icon gap. Three variants — primary, secondary, ghost — each with an
  intent (default, muted, success, error, warning, info).
- **Primary:** the intent's colour filled, an inset top highlight
  (`--aw-shadow-primary`). Hover lightens (`--aw-primary-hover`).
- **Secondary:** a raised plate (`bg-btn shadow-btn`), ink label (the
  intent's colour for a status intent). Hover steps to `--aw-btn-hover`.
- **Ghost:** no fill or edge; secondary-ink label; glint wash on hover.
- **Icon button:** a 30px square (24/30/32/38), ghost by default.
- **States:** focus-visible is a 2px accent outline at 2px offset (neutral on
  the canvas). Disabled 50% opacity. Loading swaps the icon for a spinner and
  keeps the width.
- **One primary per view.** A view has one primary action; everything else is
  secondary or ghost.

### Inputs & Fields

- 32px height, 6px radius, well fill (`--aw-well`) with `--aw-inset` edge,
  no border, 13px text. Focus: accent outline. Error: error-coloured edge
  and a 12px message below. Placeholder: muted ink. Labels are 12px/500 in
  secondary ink above the field. Input, TextArea and the native Select share
  one class list (`atoms/fieldClasses.ts`). A disabled field keeps its value
  in secondary ink rather than at half opacity. The `bare` variant (a renamed
  title) draws no focus ring — it lights its well instead — because the modal
  focuses it as it opens.

### Switches, segmented controls, selects

- **Switch** (`Toggle`): 36×20 track in a well, 16px key thumb; on = accent
  track with an on-accent thumb carrying a check. A real checkbox underneath,
  announced as `role="switch"`. Always paired with a text label; the whole
  row is the hit target. In error its track takes the error edge.
- **Segmented control** (`Segmented`): a 6px well holding 3px-radius
  segments; the selected segment is a key with ink text, the rest secondary
  ink; each is a toggle button (`aria-pressed`) in a named group. Use it
  wherever a few buttons choose one value.
- **Select / option menu** (`ButtonSelect`): an opaque secondary-button
  trigger with a chevron that turns over when open; the list is a floating
  menu (10px radius, float material, 32px rows, an accent dot on the chosen
  row), full keyboard support (arrows, Home/End, type-ahead, Esc returns
  focus). The plate is opaque so a page's ASCII field never shows through a
  label. `disabled` and `loading` block it; `loading` spins in the chevron's
  place. A native `Select` remains for plain form fields, in the field look.

### Cards and panels

- Panel fill (`--aw-surface-raised`), lit edge, 10px (card) or 14px (panel)
  radius, 16px padding, 16px gap between cards. No resting shadow, no border.
  A panel docked into the shell (`Panel docked`) is square and unlit.
- Header: 15px/600 title, optional meta line, right-aligned actions. No
  header band.
- Collapsible cards turn their chevron over on the normal duration; the body
  unmounts when collapsed.
- **Tabs** (`PanelTabs`): a 10px well strip; the active tab is a key with
  ink text and an accent icon; roving tabindex, arrow keys and Home/End. The
  right panel's strip is `textOnly` — no icons, tighter padding — because it
  has to fit **Variables · Functions · Runs** beside the collapse control from
  280px.
- **Badges**: flat 3px chips, 11px semibold with tabular figures, no border
  and no uppercase; a status badge washes in its hue at 10% and writes in that
  hue, which is held to 4.5:1 on its own wash in every theme.

### Settings rows, lists and notices

- **Settings rows:** a labelled control is a `SettingRow` (title, 12px description, control right-aligned); a boolean is a `SwitchRow` whose whole row is the hit target and whose switch is named by the title. Rows run edge to edge inside a `Card flush`, separated by hairlines.
- **Lists:** a list inside a card is `RowList` of `ListRow`s — 44px rows with a leading glyph, title, badges, a truncated (or wrapping) meta line, an always-visible trailing value and actions that appear on hover or focus. A selectable row is a real `<button>`, never a clickable div.
- **Notices:** `Notice` is the one inline message: a tone-washed block with a 16px glyph, ink body and a 13px title in the tone. An error is always an alert; warnings, info and success are silent unless the text answers an action (`live`). Success is only for an outcome the user just caused, such as an import that landed.

### Shell and navigation

The geometry below is code, not prose: `constants/SidebarNav.ts`
(`SidebarWidths`), `constants/CanvasChrome.ts` (status bar, toasts, pill) and
the `--aw-top-row` block in `index.css`. Change it there.

- **Sidebar:** 248px expanded, a 68px icon rail collapsed. The collapse
  control and Ctrl+B set the preference, which is persisted. Top to bottom:
  the head (the window drag region and the brand), global navigation
  (Workflows, Projects, Agents, Settings), then, when expanded, the workspace
  switcher, actions, search and the section's list, and at the bottom the
  footer (git sync, account, theme, Tutorials). The active item is a lit
  plate with ink text and an accent icon. The sidebar is docked into the
  shell: square, with a hairline right edge and no lit edge.
- **The rail is icons only.** It shows the four section icons and the footer
  controls, each with a tooltip. Clicking Workflows, Projects or Agents in the
  rail opens the sidebar as a temporary overlay over the canvas instead of
  squeezing a list into 68px or changing the user's preference (Settings just
  opens its page). The overlay is a modal dialog
  (focus moves in and is trapped, Escape and the backdrop close it, focus
  returns to the trigger). Below 1024px, which includes the 800px window
  floor, the sidebar is always the rail, and the preference is left as it is.
- **Resting the pointer on the rail opens it**, over the canvas and without the
  overlay's scrim or focus trap, and leaving closes it. It stays while a menu, a
  dialog or the filter is in use. The collapse control reads "Keep open"
  meanwhile. The footer does not open it: its buttons change place when the
  sidebar does. The canvas never reflows under a temporary sidebar.
- **The sidebar is not a split pane.** It sits beside the resizable
  agent|canvas split, at a fixed width. As a pane, every width change
  remounted the canvas.
- **No top bar.** No strip above the content. Each route's own first row
  (the tab bar, a page's drag row, the update banner) is the window's drag
  handle, its controls opt out, and all of them share one height with the
  sidebar head: `--aw-top-row`, 36px (40px on macOS). Windows and Linux draw
  their native controls over that row's top-right corner (36px high), and
  drag rows pad their right end clear of them (`.aw-drag-row*`). macOS's
  traffic lights sit in the sidebar head's top-left corner, inside the 68px
  rail's width: the rail hides its brand mark there, and the expanded head pads
  its brand past them.
  Save, Run and the environment selector live in the canvas toolbar; autosave
  (700ms) and Ctrl+S are unchanged.
- **Floating status bar:** a 30px float centred at the bottom of the main
  column, 16px above its floor, on every route. It shows the run state (the
  only live region) and, while the canvas is in front, the save state of the
  active tab ("Saving…" / "Save failed" / "Unsaved changes" / "Saved"). A
  refused save — a conflict, a validation error, the destructive-autosave
  guard — reads "Save failed" until a save succeeds or the canvas is reloaded
  from the server ("Load latest"). On a page route the tab is hidden, so the
  bar reports the run only, or nothing. Display-only: no controls, never
  hit-tested, and it never stages changes. The run-follow pill sits above it.
- **Toasts:** bottom-right, float material, at most four, 300px wide, six lines
  of text before the message scrolls. One problem per toast; warnings that come
  in numbers wait their turn (`utils/toastQueue.ts`), three at a time. They sit
  just above the status bar (54px from the window floor) and clear the canvas
  action stack (56px from the right edge), or the minimap (180px) while it is
  showing.
- **Page routes** (settings, environments, secrets, version history, projects,
  tutorials) share `PageColumn`: one `--aw-top-row` drag row for breadcrumbs
  and actions, then the content centred in a 1160px column with 24px sides.
  The page title (`PageTitle`, 22px) sits in the column under the row, not in
  it, so the row lines up with the sidebar head. **The canvas is always
  full-bleed.**
- **ASCII field:** page routes paint over a faint field of accent glyphs
  glowing in from past the top-right corner (`AsciiField`). It is decoration:
  hidden from assistive tech, never hit-tested, at an alpha low enough to keep
  body text contrast. It sweeps in once when a page opens (rows slide in from
  the right, top first, 520ms), again when the theme changes its accent, and is
  otherwise static. Under reduced motion it is
  painted in place. It is never mounted on the canvas: the canvas has no
  accent.

### Side Panels

- **Structure:** a fixed header, then one scroll region taking the remaining
  height. A panel's `h-full` only works inside a `min-h-0 flex-1` slot.
- **Reference content is on demand:** behind a `PanelTipsButton`, rendered as a
  `PanelTipsSheet` over the panel body (Esc to close). The trigger carries a
  single accent dot until opened once.
- **Never** stack two scroll regions in a side panel.

### Nodes (ReactFlow)

Governed by §7. Component-level form:

- **Shape:** soft slab, 180–320px wide, `--aw-radius-node` 14px.
- **BaseNode:** header (28px icon tile, then the title and its chips on one
  wrapping line, then the status glyph, `⋯` and chevron), optional run strip,
  connection handles. `⋯` appears on hover, focus, selection or while its menu
  is open; the chevron is always shown, because it is how a node expands.
- **One header line for title and chips:** they share a wrapping row one line
  high, so a chip shows whole or not at all. Every chip sits right after the
  title. The title has a 56px basis: it grows up to its own text and gives way
  before the chips. A long title truncates; a chip that does not fit is hidden.
- **Rest state is quiet:** icon tile, title, one muted rest line
  (`POST api.shop.dev/auth/login`). Configuration is one chevron away. An idle
  node shows no status glyph — the absence is the state.
- **Run lines:** plain code sets its first word in mono 500 ink and the rest one
  step quieter. Three other forms: `figure` (`200 OK`, `2 assertions` — the
  figure leads in DM Sans 600 tabular, the remainder reads as prose),
  `argumentFigure` (`waits 1.5s` — the verb stays the mono word, the duration is
  the figure) and `prose` ("Waits for all branches", all DM Sans).
- **Metrics say only what they measure:** a cell appears only with a value, and
  the row is absent when nothing was measured. It never repeats the status or
  count the result line already carries, and never pads a missing cell with a
  dash. A failed node that recorded 0ms hides its duration; a real 0 on success
  still shows.
- **Failures name their reason:** when a failure has a cause but no result to
  report, the result line reads `failed <reason>`. HTTP, gRPC and both streams
  read the runner's `error`, so a stream that never opened cannot fall back to
  its idle line.
- **The assertion chip reports the outcome:** `N failed` in the error tone, or
  `2/2` in the success tone. It is absent before a run. A failure names the
  count rather than a ratio, so the chip says how much is broken. Expanded,
  each rule shows `Passed`, `Failed` with its reason in error ink (never a
  value), or a neutral `Skipped` for a rule the run never reached. A result
  that no longer matches the configured rules is not shown, so a verdict never
  sits beside a rule it was not about.
- **Schema warning:** an icon-only warning button with the "Check the API"
  tooltip; the portalled popover holds the details. Icon-only because a chip
  that does not fit is hidden, and a hidden chip that is a control would still
  be a tab stop.
- **The browser node is capped at 288px** (`max-w-72`), inside the canvas's
  300px step; `max-w-node` (320px) would let a long locator run under the next
  node. The rest line truncates, with the full locator as its `title`.
- **Kind is told by shape, glyph and words:** the tile is a neutral key in a
  well with the glyph in secondary ink; the title and type chip name the
  protocol. There is no kind hue and no kind cap at rest, and no method pill.
- **The slab is lit, not lifted:** opaque `--aw-surface-raised` with the lit
  edge (hairline ring plus a 1–2px contact shadow) and no blurred drop. Its
  transparent at-rest border is the state channel, so a state change never
  moves a pixel.
- **A frame never flattens its members:** a frame's tint wash is
  `--aw-group-wash` — 5% in light and the neutral dark, 2% in OLED and the
  three Catppuccin themes, whose raised slab sits only a short step above the
  sunken ground. The frame's interior always stays below the slab, so a member
  node reads as a filled plate rather than an outline. A tint is carried by the
  dashed border and the dot: the border paints `--aw-group-border-mix` of the
  tint (45% in light, dark and mono; 75% in OLED and Catppuccin, where the 2%
  wash leaves it the only tint on the frame). A selected frame's border adds
  35 points, up to the full tint: 80% or 100%. The Catppuccin violet tint is the
  theme's mauve (`--aw-group-tint-violet`), because its branch-edge lavender
  reads as the info blue once it is only a dashed edge.
- **Frame bar:** one 28px key plate on the frame's top border, its left edge in
  line with the steps: tint dot and name, the close arrow on a Map, then, while
  selected, a hairline, the six tints as 12px dots in 20×24px targets, a
  hairline and Ungroup. The current tint has a ring. No control has a plate of
  its own.
- **Notes share one text edge:** the note's glyph is a 32px gutter; its title
  and body start on the same line. The body grows with its content and shows no
  native resize grip.
- **States:** Default flat. Running = amber border + breathing glow + run
  strip. Success = green border, glow settles away over 600ms. Error = red
  border, glow persists. Skipped = hairline + dash. **Selected = a full-strength
  neutral selection ring** (`--aw-glow-select`, 2px of `--aw-select`),
  composing with any state glow.
- **One fact, one rendering:** one 16px status affordance plus the border and
  glow that state implies.

### Canvas layouts and detail

- **Layout menu:** the wand in the bottom-left controls applies the default
  layout; pointing at it, right-click or a long press opens a menu of **Rows**,
  **Map** and **Line**, in that order, that stays open after a choice.
- **Chapter card (Map):** a 300×132 slab for one folded frame: tint dot, name,
  step count (`done of total` once it runs) and open arrow; up to three lines of
  what it calls, name left and `POST /orders` right in mono, each different call
  once; and along the bottom one mark per step in the order they run, 10px tall
  for a call and 4px for a check, neutral at rest and in the step's own state
  colour after. It takes a step's state border, wash, glow and glyph
  (`NODE_STATUS_STYLES`), and a failed card names the step that failed.
- **Detail levels:** from 62% zoom a step shows everything; from 20% its icon,
  name and status; below that a status block. A step never changes size.

### Connections (ReactFlow)

- **Path:** bezier while it is clear; edges leaving one node fan out from one
  source point. An edge the curve would draw behind a step or card, steeply
  across rows, backwards, or in or out of an open frame runs in right angles
  with 16px corners, only in the space between rows and columns. Edges from one
  step, or into one, share a line there; others keep 10px apart.
- **State is what the path carried:** idle stroke in `--aw-edge-idle`, which
  clears 3:1 against the canvas ground in every theme; active 1.5px amber with
  one travelling dot; traversed green at 55%; failed red; skipped dashed. An
  assertion's untaken branch rests dashed: a passed assertion's Fail edges and
  a failed one's Pass edges never carried control, so they never take the
  source's colour.
- **Selected edge:** a resting edge draws in the neutral selection ink
  (`--aw-select`) at 1.5px — never the accent. A live edge keeps the colour the
  run painted.
- **Handles:** 8px neutral sockets at rest; on approach, focus or while
  connecting they grow to 11px in the **selection ink** with a soft halo — not
  the accent. Assertion pass/fail sockets keep their status colours. The 20px
  hit area is a pseudo-element, never the handle box (edges attach to the
  box's outer face).
- **Socket labels** ("Pass", "Fail", "ready", "complete"): 11px/500 on a key
  plate, revealed by hovering or focusing the socket itself — not the node, or
  the inward plate covers a narrow node's type chip and rest line. Both stream
  outputs are labelled.
- **Midpoint affordance:** delete `×` is a 20px round key, revealed by hovering
  anywhere along the edge's interaction path, by selecting the edge, or by
  focus; it stays reachable by tab. The design's insert `+` is not built yet.
- **Backdrop:** one grid that pans and zooms with the graph — 2.5px dots at a
  24px gap in muted ink at 22%.
- **Dashed means metadata;** solid means control.

## 6. Do's and Don'ts

### Do

- **Do** reference tokens. A hex in a component is a bug (`design-tokens.test.ts`).
- **Do** give panels a lit edge and floating things the float shadow — nothing else.
- **Do** keep all proportional text in DM Sans; code, JSON and URLs in JetBrains Mono.
- **Do** draw changing and aligned numbers with `tabular-nums`.
- **Do** encode status on more than one channel — glyph plus colour, label where it fits.
- **Do** use Lucide icons (`lucide-react`) exclusively, 16px in controls.
- **Do** use existing atoms and molecules (Button, IconButton, Panel, FormField, Card, StatusBadge, EmptyState).
- **Do** use `focus-visible`, and return focus where it came from on Esc.
- **Do** use the one easing curve (`--aw-ease-chrome`) at 120/180/260ms for chrome motion.
- **Do** respect `prefers-reduced-motion`.

### Don't

- **Don't** put the accent on the canvas — see the No-Accent Canvas Rule.
- **Don't** use backdrop blur, glassmorphism, gradient text, or gradient washes.
- **Don't** use uppercase labels or positive letter-spacing.
- **Don't** give a resting panel a drop shadow, or stack elevation tiers.
- **Don't** use a radius outside 3/6/10/14, or the node family's 14 (slab) /
  6 (tile, control) / 3 (chip) / round (rail).
- **Don't** use saturated colours except the accent, status and methods.
- **Don't** use coloured side stripes thicker than 1px on cards, rows or callouts.
- **Don't** add save paths — 700ms debounced autosave, plus the one Save button and Ctrl+S that flush it. The floating bar never stages changes.
- **Don't** bypass WorkflowContext for canvas state.
- **Don't** use `any` types.
- **Don't** use emoji as UI icons.
- **Don't** choreograph page-load animations. Motion reports state or responds to input. The one exception is the ASCII field's single sweep-in behind a page (§5 Shell and navigation), which is off under reduced motion.
- **Don't** apply glow or looping animation to the chrome, or to an idle node.
- **Don't** reach for a modal first — exhaust inline and progressive alternatives.

## 7. The Node Layer: The Living Run

The workflow canvas is the one place where the chrome doctrine is deliberately
relaxed. This section records the exception, its boundaries, and why.

**The problem.** The chrome's job is to disappear. The canvas is the only
surface that shows something *happening over time*. Rendered under chrome
doctrine alone, a canvas mid-run looks like a canvas at rest: the information
is present and inert. Status becomes something you read rather than notice.

**The doctrine.** On the node layer only:

1. **Light means life.** Glow, saturation and motion belong to nodes that are
   executing or just finished. An idle node is flat and cheap to render —
   glow count is bounded by run concurrency, not node count.
2. **Quiet at rest, informative in motion.** The node body is a stage, not a
   form. Configuration lives one chevron away.
3. **Kind is told by glyph and words.** The tile, title and type chip carry
   identity; no kind hue is painted at rest.
4. **Motion explains causality.** Nothing animates that isn't reporting state.
5. **Green is an outcome.** The accent does not exist on the canvas; selection
   and focus are neutral, so green only ever means passed.

**Success settles, failure persists.** A succeeded node's glow fades over
600ms; a failed node's glow holds. On a finished canvas the only lit thing is
what went wrong.

**Where the exception stops.** It covers `components/nodes/`,
`components/atoms/flow/`, `CustomEdge`, and the canvas backdrop's dot colour.
It does **not** cover the sidebar, toolbar, footer, tab bar, the node modal,
or any atom or molecule outside the node tree. The node radius family
(`--aw-radius-node*`) and node motion family (`--aw-ease-*`, `--aw-dur-*`,
including `--aw-dur-edge-fill`, which run choreography writes at runtime) are
scoped so the boundary is enforced by token names.

**Non-negotiables.** Only `transform`, `opacity` and `box-shadow` on a
dedicated layer animate — never `width`, `height`, `top`, `left` or
`border-color` in a loop. Every looping animation is gated behind
`prefers-reduced-motion`, and under reduced motion every state remains legible
from colour, glyph and copy alone.
