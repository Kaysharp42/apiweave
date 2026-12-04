> Source: OpenMouse-Project/openmouse main d81f493 (2026-11-26).

# OpenMouse Control Panel — Design Token & Visual Foundation Specification

Reference repo: `OpenMouse-Project/openmouse` v2.0.0, `package.json` `"license": "AGPL-3.0-or-later"` (`package.json:5`).
Everything below is copied from source, with `file:line`. Where the source disagrees with its own docs, the source value is given and the disagreement is flagged.

Source of truth order (stated by the project): `src/styles/tokens.css` wins over `DESIGN.md` (`DESIGN.md:3-5`), and `src/styles/visual-contract.json` is machine-checked against it (`src/styles/visual-contract.test.ts:28-80`).

---

## 0. File map (what to read to reproduce this)

| Concern | File |
|---|---|
| All design tokens (2 blocks: geometry + 13 theme palettes) | `src/styles/tokens.css` |
| `@font-face` | `src/styles/fonts.css` |
| Reset, focus, scrollbars, reduced motion, selection | `src/styles/base.css` |
| Panels, buttons, badges, switches, segmented, menus, inputs, sliders, dialogs | `src/styles/controls.css` |
| Shell, sidebar, page frame, news strip, apply bar, toasts, help, ASCII field | `src/styles/shell.css` |
| Devices shelf / device blocks | `src/styles/home.css` |
| Device page, rail, tabs, battery chart | `src/styles/device.css` |
| Settings page, theme gallery | `src/styles/settings.css` |
| Masonry card flow, card glyphs, feature-switch tiles | `src/styles/instrument.css` |
| Per-tab area styles (performance, buttons, library, advanced, keychron, pages) | `src/styles/areas/*.css` |
| Cascade order | `src/styles/index.css:1-17` |
| Machine-checked geometry/colour contract | `src/styles/visual-contract.json` + `visual-contract.test.ts` |
| Theme bootstrap before first paint | `public/theme-init.js` |
| Preferences persistence + defaults | `src/features/settings/interface-preferences.ts` |
| ASCII glow field algorithm | `src/shared/ascii.ts`, `src/shared/AsciiField.tsx` |
| Toast chimes (synthesised, no audio files) | `src/platform/sound-manager.ts` |
| Design prose / do & don't | `DESIGN.md`, `AGENTS.md` |

Cascade order matters: `fonts → tokens → base → controls → shell → home → device → settings → areas/* → instrument` (`src/styles/index.css:1-17`). `instrument.css` is **last** and therefore overrides `.setting-card`, `.switch-row`, `.rate-slider-buttons` behaviour (masonry + tiles).

---

## 1. Design philosophy (from DESIGN.md)

Positioning sentence, verbatim (`DESIGN.md:7-8`):

> Reading: a hardware control panel for people who tune their mouse by the number. Calm, dark, precise, instrument-like. Dial ENERGY 1 / RHYTHM 2 / MOTION 1.

### Principles (`DESIGN.md:10-23`), verbatim

- **The device is the hero.** On its settings page, simple name and connection information sit above the standalone contained mouse image, directly on the page canvas with no card or stage. Device-shelf blocks retain their own existing artwork treatment.
- **Numbers first.** Settings read as figures: label above, value, unit after, meta under. All numbers are tabular.
- **Colour means something.** The accent (from the user's theme) marks the active place, the primary action, focus, slider fills and the active stage. `--ok` / `--bad` / `--warn` mark real states only. Everything else is ink.
- **Real data only.** Every value comes from the device or this browser. A value the device does not report is left out or shown as "–". Empty states say why and what fills them.
- **One idea per block.** Short titles, sentence case, no category overlines, no uppercase micro labels, no decorative dots, stripes or glows.

### Structure recipes (`DESIGN.md:25-36`), verbatim table

| Layer | Recipe |
|---|---|
| Ground | `--ground`: flat page ink, matching Desktop. The shared ASCII is the single background identity motif. |
| ASCII field | `shared/AsciiField.tsx`: the Desktop app's glow field, top right, under the sidebar and main column. Decorative (`aria-hidden`, no pointer events). |
| Chrome | Sidebar on `--ink-0` with a hairline edge. |
| Panel | `.om-panel` (or the legacy `.setting-card`): `--sheen` over `--surface-1` over `--ink-1` (opaque, so the ASCII field never shows through), `--lit` edge, `--r-md`. Featured panel: `.om-panel.is-lit` (one or two per page). |
| Row | Inside a panel: hairline `--line-1` separators. Don't nest panels. |
| Well | Inset areas (segmented controls, inputs, render stages): `--well` + `--inset-shadow`. |
| Raised | Buttons, the selected segment key, switch thumb: `--btn` / `--key`. |
| Floating | Menus, dialogs, toasts, the pending bar, help: opaque `--solid-2` + `--shadow-float`. |

### Type rules (`DESIGN.md:92-100`), verbatim bullets

- DM Sans for everything, self-hosted from `public/fonts/DMSans-Variable.ttf` (SIL OFL 1.1, licence and source record beside it), pinned to optical size 14 (`--font-opsz`) so it renders the same named instance as the Desktop app. JetBrains Mono only for raw identifiers, hex and HID logs. The ASCII field uses Cascadia Mono 11/500 at a 15.4px line.
- Scale: page title 22, panel title 15, body 13, meta 12, small 11. Figures 30 at 600.
- Sentence case everywhere. No uppercase tracked labels. Weights 400–600 (the Desktop renderer only has the 100-step named instances), no negative tracking on titles or figures.

### Shape & space rules (`DESIGN.md:102-112`), verbatim bullets

- Radii: 3 (chips), 6 (controls, rows), 10 (panels, wells), 14 (hero, device blocks, dialogs).
- Spacing on a 4px grid. Panel padding 16px; gaps between panels 16px; rows ≥ 40px; buttons 32px; switches 36×20 with a 16px thumb. Tabs: a 40px well (4px padding and gap, radius 10) holding 32px keys (radius 6).
- These numbers are shared with the Desktop app: `src/styles/visual-contract.json` is checked against `tokens.css` by `visual-contract.test.ts`, and the same file is checked against the Desktop constants.
- Device renders: always `object-fit: contain`, absolutely positioned inside their stage, never cropped.

### Controls, icons, motion, ASCII (`DESIGN.md:114-141`), verbatim

- Controls: `.om-btn` (default raised), `.is-primary` (one per view), `.is-ghost`, `.is-danger`, `.is-sm`, `.is-lg`, `.is-icon`; `.om-icon-btn`; `.om-badge` (`.is-ok/.is-bad/.is-warn/.is-accent`); `.segmented` and `.rate-slider-buttons` (well + raised key); `SwitchButton`; `OptionMenu`; `StepperSlider`; range inputs with an accent fill. Focus is the accent gap ring (`--focus`), never removed.
- Icons: lucide-react at stroke 1.8, `currentColor`, `--text-3` at rest, accent when active. Icons sit next to text that says the same thing (battery icon + percent, connection icon + "Wireless"). The battery is the custom `BatteryIcon` (fill tracks the level; low and charging change its colour).
- Motion: 120–260ms washes and fades. The device page body fades in; panels and bars rise 8px once. The ASCII field sweeps in once (520ms, rows staggered top-down) when the page loads and when the theme changes. No loops except the add-device crossfade, which stops with reduced motion. The Animations preference and `prefers-reduced-motion` both stop motion.
- ASCII field: The same field as the Desktop app, ported from its Rust source (`shared/ascii.ts`, checked line for line against a reference generated by the Rust code, `shared/ascii-golden.json`): ramp ` .:-=+*#%@`, an accent glow from the top-right corner shaped by value noise, up to 42% of the window width (24 to 104 columns), 40 rows, alpha 0.24 fading out below the middle. The seed is chosen once per page session; rows are rebuilt only when the column count changes.

### Shipping checklist (`DESIGN.md:143-150`), verbatim

- [ ] Tokens only; no new radii, shadows or hex.
- [ ] Sentence case, no overlines, no em dashes in copy.
- [ ] One primary button per view.
- [ ] Every number tabular; every value real or "–".
- [ ] Works in Emerald, Light and NieR; RTL (Arabic) mirrors correctly.
- [ ] Keyboard: every control reachable, visible focus, Escape closes dialogs.

### Never-break rules (`AGENTS.md:11-23`), verbatim

- Colours come from the tokens in `src/styles/tokens.css`. No hex, `rgb()` literals or theme-name checks in TSX or area CSS; alpha mixes use the `-rgb` triples (`rgb(var(--accent-rgb) / 0.12)`).
- Every theme (12 of them, Emerald default) is a full token set. A change must look right in Emerald, Light and NieR, and mirror correctly in Arabic (RTL).
- Sentence case everywhere. No uppercase micro labels, no category overlines, no em dashes in copy.
- Real data only: every value comes from the device or the browser; anything unknown is left out or shown as "–". Never ship placeholder numbers.
- Device artwork is always `object-fit: contain`, never cropped.
- Never hide a layout bug with `overflow: hidden`; pin the element box instead.
- Never remove a setting, control, link or string as a side effect of a UI change. Restyle, don't delete. If something has to go, say so in the PR.

Note the count discrepancy: `AGENTS.md:15` says "12 of them"; `tokens.css` defines **13** slugs (`matt, oled, violet, ice, ember, mono, miku, catppuccin-mocha, catppuccin-macchiato, catppuccin-frappe, nier-automata, light` plus the default emerald), and `interface-preferences.ts:50-64` lists 13 themes, and `DESIGN.md:86-87` says "all 12" while listing 13 names. See §2.6.

---

## 2. Colour system

### 2.1 How colour is authored

Every colour is a CSS custom property. Alpha is always expressed through an RGB triple token so callers can mix:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._

Triples in use: `--tint-rgb` (the theme's "light" hue, used for surfaces/lines), `--shade-rgb` (the theme's "dark" hue, used for shadows/wells), `--accent-rgb`. All three are space-separated channel triples (`214 228 240`), not commas (`tokens.css:62,68,74`).

Surfaces are **translucent tints over an opaque ground**, so panels stay opaque (`DESIGN.md:32`) while still picking up the theme hue:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`controls.css:1-7`)

There is **no** `backdrop-filter` anywhere in `src/` — the only blur in the product is `filter: blur(4px)` on the fake contact-shadow ellipse under a shelf device (`home.css:88-96`). No glassmorphism, no blur panels.

### 2.2 Global (non-themed) tokens

| Token | Value | Source |
|---|---|---|
| `--discord` | `#5865f2` | `tokens.css:2` |
| `--r-xs` | `3px` | `tokens.css:3` |
| `--r-sm` | `6px` | `tokens.css:4` |
| `--r-md` | `10px` | `tokens.css:5` |
| `--r-lg` | `14px` | `tokens.css:6` |

### 2.3 The shared palette block (`:root, [data-interface-theme]`) — Emerald default

Applied to `:root` **and to every element carrying `data-interface-theme`**, which is what makes a theme-gallery tile paint itself in its own theme (`tokens.css:54-55`, `InterfaceSettings.tsx:163`).

| Token | Value | Line | Role |
|---|---|---|---|
| `--ink-0` | `#08090a` | 58 | Sidebar / chrome, news strip |
| `--ink-1` | `#0c0d0f` | 59 | Page ground (via `--ground`), panel base |
| `--solid-1` | `#141618` | 60 | Opaque floating surface (help panel, bridge pop, device menu) |
| `--solid-2` | `#1b1e21` | 61 | Opaque floating surface (dialogs, menus, toasts, apply bar) |
| `--tint-rgb` | `214 228 240` | 62 | Surface/line tint triple |
| `--text-1` | `#eef0f2` | 63 | Values, titles |
| `--text-2` | `#aab0b7` | 64 | Body |
| `--text-3` | `#7f858d` | 65 | Labels, meta |
| `--text-4` | `#565b63` | 66 | Disabled/placeholder only |
| `--accent` | `#5dde89` | 67 | Active place, primary action, focus, fills |
| `--accent-rgb` | `93 222 137` | 68 | Accent triple |
| `--on-accent` | `#07160e` | 69 | Text/icon on accent fills |
| `--ok` | `#5dde89` | 70 | Real success state only |
| `--bad` | `#ff6b6b` | 71 | Real error state only |
| `--warn` | `#f2b84b` | 72 | Real warning state only |
| `--info` | `#67d8ff` | 73 | Information state |
| `--shade-rgb` | `0 0 0` | 74 | Shadow/well triple |
| `--light-a` | `0.075` | 75 | **Declared, never referenced** (dead token; see §2.7) |
| `--mark-filter` | `none` | 76 | Inverts `logo.png` in light theme |

Derived tokens in the same block:

| Token | Value | Line |
|---|---|---|
| `--surface-1` | `rgb(var(--tint-rgb) / 0.035)` | 78 |
| `--surface-2` | `rgb(var(--tint-rgb) / 0.06)` | 79 |
| `--surface-3` | `rgb(var(--tint-rgb) / 0.09)` | 80 |
| `--surface-4` | `rgb(var(--tint-rgb) / 0.13)` | 81 |
| `--well` | `rgb(var(--shade-rgb) / 0.26)` | 82 |
| `--glint` | `rgb(var(--tint-rgb) / 0.03)` | 83 |
| `--accent-soft` | `rgb(var(--accent-rgb) / 0.14)` | 84 |
| `--accent-line` | `rgb(var(--accent-rgb) / 0.45)` | 85 |
| `--line-1` | `rgb(var(--tint-rgb) / 0.07)` | 87 |
| `--line-2` | `rgb(var(--tint-rgb) / 0.11)` | 88 |
| `--line-3` | `rgb(var(--tint-rgb) / 0.18)` | 89 |
| `--sheen` | `linear-gradient(180deg, rgb(255 255 255 / 0.025), rgb(255 255 255 / 0) 60%)` | 91 |
| `--lit` | `inset 0 1px 0 rgb(255 255 255 / 0.065), inset 0 0 0 1px rgb(var(--tint-rgb) / 0.045)` | 92 |
| `--row` | `inset 0 1px 0 rgb(255 255 255 / 0.045), 0 1px 2px rgb(var(--shade-rgb) / 0.3)` | 93 |
| `--inset-shadow` | `inset 0 1px 2px rgb(var(--shade-rgb) / 0.45), 0 1px 0 rgb(255 255 255 / 0.035)` | 94 |
| `--key` | `linear-gradient(180deg, rgb(255 255 255 / 0.1), rgb(255 255 255 / 0.05)), var(--solid-2)` | 95 |
| `--key-shadow` | `inset 0 1px 0 rgb(255 255 255 / 0.09), 0 1px 3px rgb(var(--shade-rgb) / 0.5)` | 96 |
| `--btn` | `linear-gradient(180deg, rgb(255 255 255 / 0.05), rgb(255 255 255 / 0.015)), var(--surface-2)` | 97 |
| `--btn-hover` | `linear-gradient(180deg, rgb(255 255 255 / 0.075), rgb(255 255 255 / 0.03)), var(--surface-3)` | 98 |
| `--btn-shadow` | `inset 0 1px 0 rgb(255 255 255 / 0.07), 0 1px 2px rgb(var(--shade-rgb) / 0.4)` | 99 |
| `--primary-shadow` | `inset 0 1px 0 rgb(255 255 255 / 0.28), 0 1px 2px rgb(var(--shade-rgb) / 0.45)` | 100 |
| `--shadow-float` | `0 18px 44px -14px rgb(var(--shade-rgb) / 0.7), 0 2px 6px rgb(var(--shade-rgb) / 0.3)` | 101 |
| `--focus` | `0 0 0 2px var(--ink-1), 0 0 0 4px rgb(var(--accent-rgb) / 0.7)` | 102 |
| `--ground` | `var(--ink-1)` | 103 |
| `--stage-light` | `radial-gradient(62% 58% at 50% 46%, rgb(var(--accent-rgb) / 0.13), transparent 72%)` | 104 |
| `--chart-fill` | `linear-gradient(180deg, rgb(var(--accent-rgb) / 0.2), rgb(var(--accent-rgb) / 0))` | 105 |
| `--light-a` (again) | `0.075` | 75 |

Colour scheme declaration: `color-scheme: dark` on `:root, [data-interface-theme]` (`tokens.css:56`), overridden to `light` only by the light theme (`tokens.css:207`).

### 2.4 All 13 themes side by side

#### 2.4.1 Grounds / chrome / opaque surfaces

| Theme (`data-interface-theme`) | `--ink-0` | `--ink-1` | `--solid-1` | `--solid-2` | `--tint-rgb` | `--shade-rgb` | line |
|---|---|---|---|---|---|---|---|
| *(default)* / `emerald` | `#08090a` | `#0c0d0f` | `#141618` | `#1b1e21` | `214 228 240` | `0 0 0` | 58-62, 74 |
| `matt` | `#0a0908` | `#0f0d0c` | `#171513` | `#201d1a` | `240 226 214` | *(inherits)* | 109-110 |
| `oled` | `#000000` | `#000000` | `#090909` | `#141414` | `255 255 255` | `0 0 0` | 117-118, 122 |
| `violet` | `#09080c` | `#0e0c13` | `#16141d` | `#1f1c28` | `222 214 255` | *(inherits)* | 127-128 |
| `ice` | `#07090b` | `#0a0e11` | `#121820` | `#19212b` | `205 228 245` | *(inherits)* | 135-136 |
| `ember` | `#0b0807` | `#110c0a` | `#1a1411` | `#241c18` | `255 222 205` | *(inherits)* | 143-144 |
| `mono` | `#09090a` | `#0d0d0e` | `#161617` | `#1f1f21` | `232 232 236` | *(inherits)* | 151-152 |
| `miku` | `#061012` | `#0a1719` | `#102226` | `#162d32` | `190 240 236` | *(inherits)* | 160-161 |
| `catppuccin-mocha` | `#11111b` | `#1e1e2e` | `#181825` | `#313244` | `205 214 244` | `8 8 16` | 169-170, 174 |
| `catppuccin-macchiato` | `#181926` | `#24273a` | `#1e2030` | `#363a4f` | `202 211 245` | `10 10 20` | 178-179, 183 |
| `catppuccin-frappe` | `#232634` | `#303446` | `#292c3c` | `#414559` | `198 208 245` | `14 15 24` | 187-188, 192 |
| `nier-automata` | `#282620` | `#2f2d26` | `#36342c` | `#403e35` | `209 205 183` | `20 18 12` | 196-197, 201 |
| `light` | `#fbfbf9` | `#f2f2ef` | `#ffffff` | `#ffffff` | `30 30 24` | `40 36 24` | 208-209, 213 |

Note `matt/violet/ice/ember/mono/miku` do **not** redeclare `--shade-rgb`; they inherit `0 0 0` from the shared block (`tokens.css:74` + cascade), so their wells and shadows are pure black.

#### 2.4.2 Text ramp

| Theme | `--text-1` | `--text-2` | `--text-3` | `--text-4` | line |
|---|---|---|---|---|---|
| emerald | `#eef0f2` | `#aab0b7` | `#7f858d` | `#565b63` | 63-66 |
| matt | `#f3efeb` | `#b4ada6` | `#8a827a` | `#5e5751` | 111 |
| oled | `#f2f2f2` | `#b8b8b8` | `#929292` | `#666666` | 119 |
| violet | `#efedf7` | `#afabc0` | `#847f97` | `#5b576c` | 129 |
| ice | `#edf3f7` | `#a6b2bd` | `#7a8692` | `#535e69` | 137 |
| ember | `#f6efeb` | `#bbaca4` | `#8f8077` | `#625750` | 145 |
| mono | `#f1f1f3` | `#ababb1` | `#808087` | `#58585e` | 153 |
| miku | `#e7f7f6` | `#a2c4c1` | `#739996` | `#4d6e6b` | 162 |
| catppuccin-mocha | `#cdd6f4` | `#bac2de` | `#9399b2` | `#6c7086` | 171 |
| catppuccin-macchiato | `#cad3f5` | `#b8c0e0` | `#939ab7` | `#6e738d` | 180 |
| catppuccin-frappe | `#c6d0f5` | `#b5bfe2` | `#a5adce` | `#737994` | 189 |
| nier-automata | `#dad6c0` | `#bdb9a4` | `#a4a08c` | `#7f7c6c` | 198 |
| light | `#17181a` | `#45484e` | `#63676e` | `#9a9ea5` | 210 |

#### 2.4.3 Accent / brand

| Theme | `--accent` | `--accent-rgb` | `--on-accent` | line |
|---|---|---|---|---|
| emerald | `#5dde89` | `93 222 137` | `#07160e` | 67-69 |
| matt | `#f5975c` | `245 151 92` | `#1a0e06` | 112 |
| oled | `#eeeeee` | `238 238 238` | `#000000` | 120 |
| violet | `#a78bfa` | `167 139 250` | `#130b25` | 130 |
| ice | `#67d8ff` | `103 216 255` | `#06161d` | 138 |
| ember | `#ff9b62` | `255 155 98` | `#211006` | 146 |
| mono | `#f1f1f3` | `241 241 243` | `#09090b` | 154 |
| miku | `#39c5bb` | `57 197 187` | `#031413` | 163 |
| catppuccin-mocha | `#cba6f7` | `203 166 247` | `#1e1e2e` | 172 |
| catppuccin-macchiato | `#c6a0f6` | `198 160 246` | `#24273a` | 181 |
| catppuccin-frappe | `#ca9ee6` | `202 158 230` | `#303446` | 190 |
| nier-automata | `#d1cdb7` | `209 205 183` | `#2f2d26` | 199 |
| light | `#c4581f` | `196 88 31` | `#ffffff` | 211 |

`--on-accent` is always a near-black or the theme's own ground; on `light` it flips to `#ffffff`.

#### 2.4.4 Semantic states

| Theme | `--ok` | `--bad` | `--warn` | `--info` | line |
|---|---|---|---|---|---|
| emerald | `#5dde89` | `#ff6b6b` | `#f2b84b` | `#67d8ff` | 70-73 |
| matt | `#7fd49a` | `#ff6f6b` | `#f2c14b` | `#7cc8f0` | 113 |
| oled | `#5dde89` | `#ff6b6b` | `#f2b84b` | `#67d8ff` | 121 |
| violet | `#6fdc9b` | `#ff6f86` | `#f2c14b` | `#7fc6ff` | 131 |
| ice | `#6fdc9b` | `#ff6f7a` | `#f2c14b` | `#67d8ff` | 139 |
| ember | `#7fd49a` | `#ff6b6b` | `#f2c14b` | `#7cc8f0` | 147 |
| mono | `#8fd8a8` | `#ff7a7a` | `#e9c46a` | `#a9c8e8` | 155 |
| miku | `#7ee0a6` | `#ff6f9a` | `#f2c96b` | `#86d6ff` | 164 |
| catppuccin-mocha | `#a6e3a1` | `#f38ba8` | `#f9e2af` | `#89b4fa` | 173 |
| catppuccin-macchiato | `#a6da95` | `#ed8796` | `#eed49f` | `#8aadf4` | 182 |
| catppuccin-frappe | `#a6d189` | `#e78284` | `#e5c890` | `#8caaee` | 191 |
| nier-automata | `#b3bb8c` | `#d47a65` | `#cdbb70` | `#b5b096` | 200 |
| light | `#16803c` | `#c42b33` | `#8a5a00` | `#0b6fa4` | 212 |

In `emerald`, `--ok` and `--accent` are the *same* green (`#5dde89`), by design ("colour means something", and status green is the brand green).

#### 2.4.5 Per-theme material overrides

Only `oled`, `nier-automata` and `light` override derived/material tokens; every other theme reuses the shared derived set (which is expressed in terms of that theme's `--tint-rgb` / `--shade-rgb`, so it re-derives automatically).

| Token | `oled` (116-124) | `nier-automata` (195-204) | `light` (206-238) |
|---|---|---|---|
| `--surface-1` | `#000000` | `rgb(var(--tint-rgb) / 0.035)` | `#ffffff` |
| `--surface-2` | `#0b0b0b` | `rgb(var(--tint-rgb) / 0.06)` | `#f6f6f3` |
| `--surface-3` | `#151515` | `rgb(var(--tint-rgb) / 0.09)` | `#ecece8` |
| `--surface-4` | `rgb(var(--tint-rgb) / 0.13)` | same | `#e3e3de` |
| `--well` | `rgb(var(--shade-rgb) / 0.26)` | same | `rgb(30 30 24 / 0.045)` |
| `--glint` | `transparent` | `rgb(var(--tint-rgb) / 0.03)` | `rgb(30 30 24 / 0.035)` |
| `--line-1` | `rgb(var(--tint-rgb) / 0.07)` | same | `rgb(30 30 24 / 0.08)` |
| `--line-2` | `0.11` | same | `rgb(30 30 24 / 0.13)` |
| `--line-3` | `0.18` | same | `rgb(30 30 24 / 0.2)` |
| `--sheen` | `none` | shared | `linear-gradient(#ffffff, #ffffff)` |
| `--lit` | shared | shared | `0 0 0 1px rgb(30 30 24 / 0.075), 0 1px 2px rgb(30 30 24 / 0.05)` |
| `--row` | shared | shared | `0 0 0 1px rgb(30 30 24 / 0.075), 0 1px 2px rgb(30 30 24 / 0.04)` |
| `--inset-shadow` | shared | shared | `inset 0 1px 2px rgb(30 30 24 / 0.1), inset 0 0 0 1px rgb(30 30 24 / 0.05)` |
| `--key` | shared | shared | `#ffffff` |
| `--key-shadow` | shared | shared | `0 0 0 1px rgb(30 30 24 / 0.1), 0 1px 2px rgb(30 30 24 / 0.14)` |
| `--btn` | shared | shared | `#ffffff` |
| `--btn-hover` | shared | shared | `#f6f6f3` |
| `--btn-shadow` | shared | shared | `0 0 0 1px rgb(30 30 24 / 0.13), 0 1px 2px rgb(30 30 24 / 0.06)` |
| `--primary-shadow` | shared | shared | `0 1px 2px rgb(30 30 24 / 0.22)` |
| `--shadow-float` | shared | shared | `0 18px 44px -14px rgb(30 30 24 / 0.28), 0 2px 6px rgb(30 30 24 / 0.08)` |
| `--stage-light` | shared | `… rgb(var(--accent-rgb) / 0.06) …` | `… rgb(var(--accent-rgb) / 0.08) …` |
| `--ground` | `#000000` | shared | shared |
| `--light-a` | shared | `0` | `0.05` |
| `--mark-filter` | shared | shared | `invert(1)` |

`--light-a` values per theme: emerald `0.075` (75), mono `0.045` (156), miku `0.1` (165), nier `0` (202), light `0.05` (214). It is **never consumed** (see §2.7).

### 2.5 Focus ring, overlays, charts

| Concern | Token / rule | Source |
|---|---|---|
| Focus ring | `0 0 0 2px var(--ink-1), 0 0 0 4px rgb(var(--accent-rgb) / 0.7)` — a 2px ground-coloured gap then a 4px 70% accent ring | `tokens.css:102` |
| Focus application | `:focus { outline: none }`; `:focus-visible { outline: none; box-shadow: var(--focus) }`; inputs/textarea/select get the same | `base.css:32-34` |
| Alternate (outline) focus | `outline: 2px solid var(--accent-line)` on the bridge status line (`shell.css:93`, offset 1px), help launcher (`shell.css:240`, offset 3px), device-block hit area (`home.css:71`, offset 2px), help list buttons (`shell.css:272`, offset −2px) | see lines |
| Selection | `::selection { background: rgb(var(--accent-rgb) / 0.3) }` | `base.css:30` |
| Dialog backdrop | `rgb(var(--shade-rgb) / 0.6)` | `controls.css:464` |
| Shortcut dialog backdrop | `rgb(var(--shade-rgb) / .6)` | `areas/library.css:90` |
| Accent wash (hover) | `--glint` = tint @ 0.03 (flat, not a gradient) | `tokens.css:83` |
| Accent soft fill | `--accent-soft` = accent @ 0.14 | `tokens.css:84` |
| Accent hairline | `--accent-line` = accent @ 0.45 | `tokens.css:85` |
| Chart area fill | `fill: rgb(var(--accent-rgb) / 0.14)` | `device.css:94` |
| Chart line | `stroke: var(--accent); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round` | `device.css:95` |
| Chart guide | `stroke: var(--line-1); stroke-width: 1` (+ `vector-effect: non-scaling-stroke`) | `device.css:93` |
| Chart point | `fill: var(--accent); stroke: var(--solid-2); stroke-width: 2` | `device.css:91` |
| Chart cursor | `stroke: var(--text-3); stroke-dasharray: 3 3` | `device.css:90` |
| `--chart-fill` | `linear-gradient(180deg, rgb(var(--accent-rgb) / 0.2), rgb(var(--accent-rgb) / 0))` — **declared, never used**; the battery chart paints `rgb(...) / 0.14` directly | `tokens.css:105`, `device.css:94` |
| Stage light (behind a device) | `radial-gradient(62% 58% at 50% 46%, rgb(var(--accent-rgb) / 0.13), transparent 72%)` | `tokens.css:104` |

Status pills inside the hardware test page use `color-mix` rather than the alpha triple, at *different* percentages from badges:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`areas/pages.css:16-19`)

Badges use 13% (`controls.css:88-91`), the firmware badge 13% (`controls.css:405`), the hardware-test banner 5% (`areas/pages.css:46-48`), stage result 8% (`areas/pages.css:39-40`). Copy these percentages exactly — they are not interchangeable.

### 2.6 How theme switching works

There is **no** `.dark` class, no `data-theme`, and no `prefers-color-scheme` palette swap. The mechanism is one attribute plus a pre-paint script:

1. **Persisted setting**: `localStorage["openmouse-interface-settings-v1"]`, JSON body `{ theme, colorMode, locale, reducedMotion, expandSections, showExperimental, instantFlash, enabledSounds, glassIntensity }` (`interface-preferences.ts:37-49`). Defaults: `theme: "Emerald"`, `colorMode: "System"`, `reducedMotion: false`, `glassIntensity: 100` (`interface-preferences.ts:66-76`). Read failures fall back to defaults, never throw (`interface-preferences.ts:113-131`).
2. **Pre-paint bootstrap**: `public/theme-init.js` runs synchronously in `<head>` (`index.html:7`) so the app never flashes the wrong theme (`theme-init.js:1-4`). It:
   - reads the same key (`theme-init.js:7`);
   - resolves dark/light from `colorMode` else `matchMedia("(prefers-color-scheme: dark)")` (`:8-10`);
   - writes `html[data-color-scheme]` + inline `style.colorScheme` + a `<meta name="color-scheme">` (`:11-19`);
   - slugifies the saved theme and whitelists 12 slugs, defaulting to `emerald` (`:20-28`);
   - sets `<html lang>` and `dir="rtl"` for Arabic (`:29-32`).
3. **Slug mapping** (`interface-preferences.ts:143-152`): lowercase → `é`→`e` → every run of non-alphanumerics to `-` → trim dashes. So `"Catppuccin Frappé"` → `catppuccin-frappe`, `"NieR: Automata"` → `nier-automata`, `"Light"` → `light`.
4. **Runtime attribute**: `App.tsx:105-110` mirrors `themeSlug` onto `document.documentElement.dataset.interfaceTheme`; `App.tsx:168-179` also puts `data-interface-theme={themeSlug}` on the `.om-shell` div. Because the shared palette block is `:root, [data-interface-theme]` (`tokens.css:54-55`), any subtree can carry its own theme — that is how the settings gallery paints each tile in its own theme (`InterfaceSettings.tsx:163`) with no per-theme component code.
5. **CSS consumption**: only `[data-interface-theme="…"]` selectors override tokens (`tokens.css:108-238`). `theme-init.js` lists `["matt","emerald","violet","ice","ember","mono","miku","catppuccin-mocha","catppuccin-macchiato","catppuccin-frappe","nier-automata","light"]` (`theme-init.js:26`) — **`oled` is missing there**, although `tokens.css:116` and `interface-preferences.ts:57` both support it. A user on OLED therefore gets an emerald first paint, corrected after React mounts. Reproduce the behaviour, but treat this as a bug, not a spec.

Consequences for a re-implementation:
- `colorMode` (Light/Dark/System) does **not** switch palettes; it only sets `color-scheme` (native scrollbars/form controls) and the `<meta>` (`theme-init.js:11-19`). "Light" the *theme* is the only light palette.
- A theme is a **full token set**, not a delta, and no component may branch on a theme name (`DESIGN.md:86-90`).

### 2.7 Colour tokens declared but unused (do not port as "features")

Confirmed by grepping `src/` for each name:

| Token | Status |
|---|---|
| `--light-a` | Declared 6× (`tokens.css:75,156,165,202,214`), zero consumers. Vestigial "glass intensity" value; the `glassIntensity` preference (`interface-preferences.ts:46,75`) is likewise stored but never applied to CSS. |
| `--chart-fill` | Declared (`tokens.css:105`), zero consumers; the real chart uses `rgb(var(--accent-rgb) / 0.14)`. |
| `--discord` | Used twice, both for the Discord brand glyph (`shell.css:287,290`). It is a brand colour, not a state colour. |

---

## 3. Typography

### 3.1 Families

| Token | Value | Source |
|---|---|---|
| `--font-sans` | `"DM Sans", system-ui, -apple-system, "Segoe UI", "Noto Sans", "Noto Sans Arabic", "Noto Sans JP", "Noto Sans KR", "Noto Sans SC", sans-serif` | `tokens.css:8` |
| `--font-mono` | `"JetBrains Mono", ui-monospace, "Cascadia Mono", monospace` | `tokens.css:9` |
| `--font-ascii` | `"Cascadia Mono", ui-monospace, monospace` | `tokens.css:10` |
| `--font-opsz` | `"opsz" 14` | `tokens.css:11` |

Applied at the root of the app shell, not the document:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`shell.css:9-11`)

`body` carries the same family/size plus `line-height: 1.45` (`base.css:7-17`). Because the shell sets `font-variation-settings: "opsz" 14`, DM Sans is pinned to its optical-size-14 named instance for the whole app — including at 30px figures, which deliberately do **not** switch to a display optical size.

### 3.2 Font files, licences, origins

| Family | Weights declared | Files | Licence | Source |
|---|---|---|---|---|
| DM Sans (variable) | `font-weight: 100 1000`, `font-style: normal`, `font-display: swap` | `public/fonts/DMSans-Variable.ttf`, 240,164 bytes, sha256 `8cd08d97e89c24d0aa92edd2f0f4c8ee6195eee9b7c9f154865a58b02f0c1c0d` | **SIL OFL 1.1** (`public/fonts/DM-Sans-OFL.txt:1-3`, "Copyright 2014 The DM Sans Project Authors") | `src/styles/fonts.css:1-7`; provenance in `public/fonts/DM-Sans-source.json` (Google Fonts repo revision `5b35b7208dd4100571326fdf37f030b32a524232`, path `ofl/dmsans/DMSans[opsz,wght].ttf`) |
| JetBrains Mono | `wght@400;500` | **not self-hosted** — loaded from `https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&display=swap` with `preconnect` to `fonts.googleapis.com` / `fonts.gstatic.com` | OFL 1.1 upstream (JetBrains Mono is OFL), but **no licence file in this repo** | `index.html:8-11`; allowed by CSP `style-src https://fonts.googleapis.com; font-src … https://fonts.gstatic.com` (`public/_headers`) |
| Cascadia Mono | 11px / weight 500 in the ASCII field, 15.4px line | **no file shipped** — resolves to the OS mono fallback when absent | Microsoft, OFL 1.1 upstream; nothing redistributed here | `tokens.css:10`, `shell.css:299-306`, `DESIGN.md:95-97` |

The `@font-face` is exactly:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`fonts.css:1-7`)

Note it declares `format("truetype")` (not `truetype-variations`), one file for the whole 100–1000 axis, and there is **no italic face** — `font-synthesis: none` on `body` (`base.css:14`) means faux italics/weights are disabled.

### 3.3 Type scale tokens

| Token | Value | Where it is actually used (first occurrence) |
|---|---|---|
| `--fs-title` | `22px` | `.om-page-head h1` (`shell.css:142`), `.om-device-name` (`device.css:13`) |
| `--fs-h2` | `15px` | `.om-panel-head h2` (`controls.css:20`), `.setting-heading h2/h3` (`controls.css:394`), `details > summary` (`controls.css:356`) |
| `--fs-body` | `13px` | `body` (`base.css:12`), `.om-shell` (`shell.css:10`), `.om-nav-item` (`shell.css:41`), `.om-tab` is 12.5px instead |
| `--fs-meta` | `12px` | `.om-meta` (`controls.css:32`), `.om-label` (`controls.css:33`), `.setting-description` (`controls.css:446`), `.news-banner` (`shell.css:151`) |
| `--fs-small` | `11px` | `.om-badge` (`controls.css:84`), `.om-side-heading` (`shell.css:55`), `.om-brand-build` (`shell.css:32`), `.stepper-slider-scale` (`controls.css:321`) |
| `--fs-figure` | `30px` | `.om-setup-figure .om-fig` (`device.css:70`) — *overrides* the base `.om-fig` 28px |
| `--fs-crumb` | `11px` | `.om-crumbs` (`device.css:30`) |
| `--fs-connection` | `12px` | `.om-device-status` (`device.css:14`) |

### 3.4 Type scale as rendered (including off-scale values)

The token set is not the whole story; components hard-code a number of sizes. Enumerated from a `font-size: <n>px` scan of `src/**/*.css`:

| Size | Weight | Where | Source |
|---|---|---|---|
| 9.5px | mono | admin heatmap labels only (out of scope) | `admin.css:128,131` |
| 10px | — | admin axis/table heads; keychron curve ticks | `admin.css:101,116`, `areas/keychron.css:28` |
| 10.5px | — | admin mini labels/pills | `admin.css:105,110` |
| 11px | 500/600 | `.om-ascii-row` (11/500), `.om-badge`, `.om-side-heading`, `.om-brand-build`, `.om-nav-ext` (11px), `.om-bridge-line`, `.om-bridge-line-flag` | `shell.css:303,52,55,32,90,98`, `controls.css:84` |
| 11.5px | — | admin chart sub/focus | `admin.css:97,99` |
| 12px | 500/550/600 | `.segmented > button`, `.om-chip`, `.setting-heading output`, `.stepper-slider-badge`, `.assignment-button-number` | `controls.css:127,84,401,306`, `areas/library.css:84` |
| 12.5px | 550/600/650 | `.om-btn`, `.connect-button`, `.option-menu-trigger`, `select`, text inputs, `.om-tab`, `.rate-slider-buttons > button`, `.apply-bar-revert/apply`, `.om-side-device-name` | `controls.css:42,217,255,265`, `device.css:49`, `controls.css:337`, `shell.css:184,81` |
| 13px | 400/550 | `.om-btn.is-lg`, `.om-help-list button`, body default, `.switch-row-label` (instrument tile), `.performance-figure` inherits | `controls.css:60`, `shell.css:269`, `instrument.css:95` |
| 13.5px | — | admin chart title, kv value | `admin.css:96,137` |
| 14px | 650 | `.om-bridge-pop-head h2`, `.om-device-menu-pop.is-confirm strong`, empty-home `.om-device-block-meta`, `.om-device-block-action` (empty state) | `shell.css:107`, `home.css:131,153,154` |
| 14.5px | 600 | admin brand name | `admin.css:39` |
| 15px | 600/650/500 | `.om-brand-name` (650), `.om-panel-head h2` via token, `.om-help-head strong` (650) | `shell.css:31,257` |
| 16px | 650 | `.om-dialog-head h2` (650), `.om-device-block-name` (650), `.shortcut-dialog h3` (650) | `controls.css:470`, `home.css:78`, `areas/library.css:93` |
| 17px | 650 | `.showcase-sidebar-name` | `device.css:121` |
| 18px | 600/650 | `.om-fig.is-sm` (600), `#polling-card .rate-slider-head output` (650), `#bunny-hop-input` (650) | `controls.css:104`, `areas/performance.css:300,337` |
| 20px | — | admin tile | `admin.css:78` |
| 22px | 600 | page title token; empty-state `.om-device-block-name` (22, tracking −0.02em) | `home.css:152` |
| 23px | 600 | admin mini value | `admin.css:107` |
| 24px | 650 | `#dpi-output` at ≤1180px | `areas/performance.css:348` |
| 26px | — | admin brand mark | `admin.css:37` |
| 28px | 600/650 | base `.om-fig` (600), `#polling-card .setting-heading > .performance-figure` (650) | `controls.css:98`, `areas/performance.css:290` |
| 30px | 600 | `.om-setup-figure .om-fig`, `.keychron-figure` | `device.css:70`, `areas/keychron.css:45` |
| 76px | 700 | admin live counter (out of scope) | `admin.css:86` |

For a faithful port, treat `22/15/13/12/11/30` as the scale and `12.5` (controls), `28` (figure), `18` (small figure), `16` (dialog/shelf title) as documented exceptions.

### 3.5 Line height

| Element | `line-height` | Source |
|---|---|---|
| `body` | `1.45` | `base.css:13` |
| `textarea` | `1.45` | `controls.css:267` |
| `.om-fig` | `1.05` | `controls.css:98` |
| `.om-setup-figure .om-fig` | `32px` (fixed, token size is 30px) | `device.css:70` |
| `.om-device-name` | `28px` (fixed, 22px type) | `device.css:13` |
| `.om-brand-text` | `1.2` | `shell.css:30` |
| `.om-help-list button` | `1.35` | `shell.css:269` |
| `.om-help-list p`, `.om-bridge-pop-body` | `1.55` | `shell.css:275,109` |
| `.setting-note`, `.field-note` | `1.5` | `controls.css:411` |
| `.setting-description` | `1.45` | `controls.css:446` |
| `.switch-row-label` (tile) | `1.3` | `instrument.css:95` |
| `.keychron-face` | `1.15` | `areas/keychron.css:9` |
| `.om-ascii-row` | `15.4px` (fixed; font is 11px, i.e. 1.4) | `shell.css:303` |
| `.keychron-figure`/`#polling-card` figure | `1.1` | `areas/performance.css:293` |

### 3.6 Letter-spacing

| Rule | Value | Source |
|---|---|---|
| `h1,h2,h3,h4` base | `-0.01em` | `base.css:20` |
| `.om-panel-head h2` | `0` | `controls.css:20` |
| `.om-page-head h1` | `0` | `shell.css:142` |
| `.om-device-name` | `0` | `device.css:13` |
| `.om-fig`, `.om-fig .om-unit` | `0` | `controls.css:99,103` |
| `.setting-heading h2,h3` | `-0.01em` | `controls.css:394` |
| `.om-brand-name` | `-0.015em` | `shell.css:31` |
| `.om-device-block-name` | `-0.015em` (empty state `-0.02em`) | `home.css:78,152` |
| `.showcase-sidebar-name` | `-0.015em` | `device.css:121` |
| `.performance-figure` | `-0.02em` | `instrument.css:172` |
| `#polling-card` figure | `-0.02em` | `areas/performance.css:292` |
| `.om-side-heading`, `.om-panel-head h2` | `0` | `shell.css:55`, `controls.css:20` |
| Positive tracking | **only** in `admin.css` (`.04em`–`.08em` uppercase labels) — the admin dashboard is outside the DESIGN.md contract and must **not** be copied | `admin.css:40,81,105,116,136` |

Rule: titles and figures are tracked at `0` or negative; nowhere in the control panel is a label tracked positive, and nowhere is a label uppercase (`DESIGN.md:99-100`, `AGENTS.md:17`).

### 3.7 Numerals

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`base.css:28`)

Plus explicit `font-variant-numeric: tabular-nums` on: `.om-fig` (`controls.css:100`), `.om-kv > li > :last-child` (`controls.css:114`), `.om-chip` (128), `.om-stat` (134), `.stepper-slider-head output` (307), `.slider-field-input input` (310), `.stepper-slider-scale` (321), `.rate-slider-head output` (326), `.rate-slider-buttons > button` (338), `.setting-heading output` (402), `.om-side-device-sub` (82), `.om-device-fact` (15), `.om-battery-tooltip` (92), `.om-battery-axis` (96), `.om-device-block` stats, `.assignment-button-number`, `.slot-lod-index`, `.keychron-curve-tick`, `.wooting-key-mm`, toast counts, etc.

Monospace is reserved (`DESIGN.md:95-96`): `--font-mono` is used for `code, kbd, samp, pre` (`base.css:29`), the profile-key textareas (`settings.css:50`), the bridge manual-update command (`shell.css:161`), preview launcher keys (`settings.css:62`), `.performance-figure` (`instrument.css:170-173`), the keychron unknown-key face (`areas/keychron.css:46`), and nowhere else in the control panel. `code/kbd/samp/pre` are also set to `font-size: 0.92em` (`base.css:29`).

---

## 4. Space, shape, depth

### 4.1 Spacing / geometry tokens (`tokens.css:27-51`)

| Token | Value | Meaning |
|---|---|---|
| `--sidebar-w` | `248px` | Expanded sidebar |
| `--sidebar-w-collapsed` | `68px` | Icon rail |
| `--sidebar-inline` | `10px` | Sidebar horizontal padding |
| `--nav-h` | `36px` | Nav row height |
| `--nav-inline` | `10px` | Nav row inline padding |
| `--nav-icon` | `17px` | Nav icon box |
| `--page-x` | `32px` | Page side padding |
| `--page-top` | `28px` | Page top padding |
| `--content-w` | `1160px` | Max content box |
| `--rail-w` | `280px` | Device rail (≥1000px container) |
| `--rail-w-medium` | `220px` | Device rail (≥760px container) |
| `--rail-gap` | `16px` | Rail ↔ workspace gap |
| `--rail-art-inset` | `0px` | Rail art inset |
| `--rail-art-stacked` | `128px` | Rail art width when stacked |
| `--tab-well-h` | `40px` | Tab well height |
| `--tab-h` | `32px` | Tab key height |
| `--tab-pad` | `4px` | Tab well padding |
| `--tab-gap` | `4px` | Tab key gap |
| `--panel-pad` | `16px` | Panel padding |
| `--panel-gap` | `16px` | Gap between panels |
| `--row-min` | `40px` | Minimum row height |
| `--control-h` | `32px` | Button height |
| `--switch-w` | `36px` | Switch width |
| `--switch-h` | `20px` | Switch height |
| `--switch-thumb` | `16px` | Switch thumb |

These 25 numbers are asserted equal to `visual-contract.json` (`visual-contract.test.ts:28-66`). A tenth of a pixel off fails CI.

### 4.2 Spacing actually used (4px grid + documented exceptions)

| Context | Value | Source |
|---|---|---|
| Shell grid | `var(--sidebar-w) minmax(0,1fr)` | `shell.css:4` |
| Sidebar padding | `14px 10px 12px` | `shell.css:22` |
| Sidebar block gap | `18px` | `shell.css:19` |
| Sidebar head min-height | `40px`, padding-inline `6px 0` | `shell.css:27` |
| Nav list gap | `2px` | `shell.css:35` |
| Nav row gap (icon↔label) | `11px` | `shell.css:37` (also `visual-contract.json:7` `navGap: 11`, **not** a token) |
| Sidebar device row | min-height `46px`, padding `5px 8px 5px 6px`, art `36×36` | `shell.css:59,69` |
| Sidebar footer | gap `10px`, padding-top `10px` | `shell.css:85` |
| Page frame | `width: 100%; max-width: calc(var(--content-w) + 2 * var(--page-x)); padding: var(--page-top) var(--page-x) 120px;` gap `16px` | `shell.css:139` |
| Page bottom padding with pending changes | `140px` | `shell.css:191` |
| Panel head | min-height `52px`, padding `14px 16px 8px`, gap `10px` | `controls.css:13-19` |
| Panel body | padding `6px 16px 16px` | `controls.css:23` |
| Panel foot | padding `12px 16px 14px` | `controls.css:26` |
| Settings row | min-height `60px`, padding `12px 18px`, gap `24px` | `controls.css:436-441` |
| Settings row (in group) | padding-inline `18px` | `settings.css:4` |
| Switch row | min-height `40px`, gap `16px` | `controls.css:181-186` |
| Button | height `32px`, padding-inline `13px`, gap `7px`, radius `6px` | `controls.css:35-45` |
| Button sm / lg / icon | `26px`/`38px`/`32px` wide | `controls.css:60-63` |
| Icon button | `30×30` | `controls.css:65-72` |
| Badge | height `22px`, padding-inline `8px`, gap `5px` | `controls.css:78-86` |
| Chip | height `28px`, min-width `60px`, padding-inline `10px` | `controls.css:120-129` |
| Switch | `36×20`, padding `2px`, thumb `16px`, travel `16px` | `controls.css:154-176` |
| Segmented | padding `3px`, gap `2px`; buttons `28px` tall, `min-width 44px`, padding-inline `11px`, radius `4px` | `controls.css:188-208` |
| Option menu | trigger `32px`/padding-inline `11px 9px`; list offset `4px`, padding `4px`, item min-height `32px`/padding `6px 10px`, max-height `300px` | `controls.css:210-247` |
| Select / inputs | `32px` / `min-height 32px`, padding `6px 10px` | `controls.css:249-266` |
| Range input | height `20px`, track `4px` (radius 2), thumb `14px` (`margin-top: -5px`) | `controls.css:271-296` |
| Stepper | grid gap `6px`, inputs `28px 1fr 28px` gap `10px`, scale padding-inline `38px` | `controls.css:302-322` |
| Diameter slider field | `grid-template-columns: minmax(0,1fr) minmax(72px,96px)`, gap `12px` | `controls.css:308` |
| Dialog | max-width `min(560px, 100vw - 48px)`, max-height `100vh - 64px`, head padding `18px 18px 6px 20px`, body `8px 20px 18px`, foot `12px 16px 16px` | `controls.css:452-472` |
| Card flow | `columns: 2 400px`, column-gap `16px`, item margin-bottom `16px` | `instrument.css:1-17` |
| Settings grid (auto-fill) | `minmax(min(100%, 420px), 1fr)`, gap `14px` | `controls.css:370-375` |
| Performance columns | `260px minmax(0,1fr)`, gap `16px`; controls `minmax(min(100%,440px),1fr)` | `device.css:98-102` |
| Overview grid | `1fr 1fr`, gap `16px` | `device.css:79` |
| Hardware test grid | `260px minmax(0,1fr)`, gap `16px`, sticky top `18px` | `areas/pages.css:3-4` |
| Devices shelf | `grid-auto-columns: minmax(280px, 330px)`, gap `16px`, padding `2px 2px 6px` | `home.css:8-21` |
| Empty shelf | `minmax(300px, 420px)` | `home.css:150` |
| Device block | min-height `clamp(440px, 58vh, 560px)`, padding `16px 16px 14px`, gap `8px` | `home.css:43-49` |
| Empty device block | min-height `clamp(440px, 64vh, 620px)`, padding `22px 22px 18px` | `home.css:151` |
| Apply bar | bottom `20px`, width `min(680px, 100% - 48px)`, padding `10px 10px 10px 16px`, gap `14px` | `shell.css:165-176` |
| Toast | width `min(380px, 100vw - 40px)`, offset `20px/20px`, gap `8px`, padding `12px 10px 12px 14px` | `shell.css:198-210` |
| Help launcher | `44×44` circle at `right 20px / bottom 22px`; panel `bottom 78px`, width `min(380px, 100vw-40px)` | `shell.css:228-253` |
| Theme tile | preview height `64px`, grid `22% 1fr`, gap `8px`, padding `6px 6px 9px` | `settings.css:16-41` |
| Card glyph | `30×30` at `top 15px / left 16px`, radius `8px` | `instrument.css:42-53` |
| Feature tile (switch row) | min-height `96px`, padding `12px`, gap `14px 8px`, radius `10px` | `instrument.css:69-84` |
| Device page art | `width: var(--rail-art-stacked)` (`128px`), `aspect-ratio 1/1`, margin-top `12px` | `device.css:17` |

### 4.3 Radii

| Token / literal | Value | Use | Source |
|---|---|---|---|
| `--r-xs` | `3px` | Chips, badges, crumbs, small pills | `tokens.css:3` |
| `--r-sm` | `6px` | Buttons, rows, inputs, tabs, menus, icon buttons, device-row art | `tokens.css:4` |
| `--r-md` | `10px` | Panels, wells, tabs well, dialogs-foot bars, toasts | `tokens.css:5` |
| `--r-lg` | `14px` | Device blocks, hero, dialogs, help panel, bridge pop | `tokens.css:6` |
| `4px` | literal | Selected segment key, option-menu item, theme preview sheet | `controls.css:199,239`, `settings.css:40` |
| `8px` | literal | Card glyph, switch-row icon, admin tiles | `instrument.css:48,117` |
| `3px` | literal | Shelf dot idle (`border-radius: 3px` on a 6px box), admin heat cell | `home.css:36`, `admin.css:129` |
| `50%` / `99px` / `999` | literal | Switch thumb, help FAB, live dot, battery cell; Bridge flag pill `99px` | `controls.css:167`, `shell.css:232,98` |
| `calc(var(--switch-h) / 2)` | `10px` | Switch track | `controls.css:159` |

The contract asserts the radius set is exactly `[3, 6, 10, 14]` (`visual-contract.test.ts:57`, `visual-contract.json:33`).

### 4.4 Border widths

| Width | Use | Source |
|---|---|---|
| `1px` | Every hairline (`--line-1/2/3`), sidebar edge, panel foot top, news strip bottom, row separators, menu borders, help panel border, offline banner | `shell.css:25,148`, `controls.css:27,110,440`, `shell.css:248` |
| `1.6px` | Disclosure chevrons (`border-inline-end` + `border-bottom`) | `controls.css:362-363`, `areas/library.css:46` |
| `1.4px` | Battery shell stroke | `controls.css:140` |
| `1.6px` | Battery "dead" cross stroke | `controls.css:145` |
| `1.5px` | Hardware-test spinner ring | `areas/pages.css:31` |
| `1px` / `2px` | SVG chart guides / chart lines and keychron curve | `device.css:93-95`, `areas/keychron.css:27-30` |
| `3px` | Scrollbar thumb transparent border (`background-clip: content-box`) | `base.css:38` |
| `1px dashed` | Keychron "advanced" key outline (`outline-offset: -3px`) | `areas/keychron.css:13` |

Borders are almost never used for decoration: the visual edge of a panel/button is a **box-shadow** (`--lit`, `--btn-shadow`, `--key-shadow`), which is why `border: 0` appears on buttons, inputs and segments.

### 4.5 Shadows / elevation

| Token | Value | Used by | Line |
|---|---|---|---|
| `--lit` | `inset 0 1px 0 rgb(255 255 255 / 0.065), inset 0 0 0 1px rgb(var(--tint-rgb) / 0.045)` | Panel, setting card, active nav row, active sidebar device, active tab? (no — tabs use `--key-shadow`), shelf block, help FAB, dialogs, toasts (combined) | `tokens.css:92` |
| `--row` | `inset 0 1px 0 rgb(255 255 255 / 0.045), 0 1px 2px rgb(var(--shade-rgb) / 0.3)` | Preview launcher cards | `tokens.css:93` |
| `--inset-shadow` | `inset 0 1px 2px rgb(var(--shade-rgb) / 0.45), 0 1px 0 rgb(255 255 255 / 0.035)` | Wells: segmented, chip, switch track, inputs, tab well, shortcut capture, keychron map | `tokens.css:94` |
| `--key` | `linear-gradient(180deg, rgb(255 255 255 / 0.1), rgb(255 255 255 / 0.05)), var(--solid-2)` | Raised key: selected segment, chip on, switch thumb, active tab, keyboard keys | `tokens.css:95` |
| `--key-shadow` | `inset 0 1px 0 rgb(255 255 255 / 0.09), 0 1px 3px rgb(var(--shade-rgb) / 0.5)` | Same as above | `tokens.css:96` |
| `--btn` | `linear-gradient(180deg, rgb(255 255 255 / 0.05), rgb(255 255 255 / 0.015)), var(--surface-2)` | Default button, select, option trigger, stepper ± | `tokens.css:97` |
| `--btn-hover` | `linear-gradient(180deg, rgb(255 255 255 / 0.075), rgb(255 255 255 / 0.03)), var(--surface-3)` | Button hover | `tokens.css:98` |
| `--btn-shadow` | `inset 0 1px 0 rgb(255 255 255 / 0.07), 0 1px 2px rgb(var(--shade-rgb) / 0.4)` | Default button | `tokens.css:99` |
| `--primary-shadow` | `inset 0 1px 0 rgb(255 255 255 / 0.28), 0 1px 2px rgb(var(--shade-rgb) / 0.45)` | Primary (accent) button | `tokens.css:100` |
| `--shadow-float` | `0 18px 44px -14px rgb(var(--shade-rgb) / 0.7), 0 2px 6px rgb(var(--shade-rgb) / 0.3)` | Menus, dialogs, toasts, apply bar, help, bridge pop, tooltips | `tokens.css:101` |

Elevation is always **`--lit` + `--shadow-float`** for floating things (`box-shadow: var(--lit), var(--shadow-float)` — `controls.css:460`, `shell.css:174,209,235,251`) and **`--lit` alone** for panels. There is no multi-step elevation scale; "floating" vs "panel" is binary and is communicated by an opaque surface plus the float shadow.

Composed shadows (not tokens):

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`home.css:63`, `controls.css:386`, `shell.css:226`, `instrument.css:50,104`)

Filter shadows (device artwork only):

| Rule | Value | Source |
|---|---|---|
| Shelf render | `drop-shadow(0 16px 20px rgb(var(--shade-rgb) / 0.45))` | `home.css:101` |
| Shelf contact ellipse | `radial-gradient(closest-side, rgb(var(--shade-rgb) / 0.55), transparent)` + `blur(4px)` | `home.css:88-96` |
| Add-device showcase | `grayscale(0.25) drop-shadow(0 14px 18px rgb(var(--shade-rgb) / 0.45))` | `home.css:146` |
| Sidebar showcase | `drop-shadow(0 14px 18px rgb(var(--shade-rgb) / 0.5))` | `device.css:119` |
| Button-map art | `drop-shadow(0 14px 18px rgb(var(--shade-rgb) / .5))` | `areas/buttons.css:119` |

### 4.6 Blur / backdrop

- `backdrop-filter`: **none anywhere**.
- Only blur: `filter: blur(4px)` on the device contact ellipse (`home.css:94`).
- No `--blur-*` token exists. If porting to Tailwind, do not invent a blur scale.

### 4.7 Z-index scale

| z | Element | Source |
|---|---|---|
| `0` | `.om-ascii` background field; `.om-device-block-hit` click layer; shelf art shadow (`-1`) | `shell.css:296`, `home.css:66,95` |
| `1` | Sidebar, main column, device-block content above the hit layer, button-map dot | `shell.css:20,133`, `home.css:72,77`, `areas/buttons.css:121` |
| `3` | Device-block top row (above content) | `home.css:77` |
| `20` | Device ⋯ menu popover | `home.css:112` |
| `30` | Pending-changes apply bar | `shell.css:166` |
| `40` | Option menu list, LOD select menu | `controls.css:226`, `areas/performance.css:270` |
| `60` | Bridge popover, toast stack, help launcher, help panel | `shell.css:101,199,229,244` |
| `100` | Shortcut/dialog backdrop | `areas/library.css:90` |
| `200` | Offline banner | `platform/offline-banner.css:5` |
| top layer | native `<dialog>` (not a z-index) | `controls.css:452` |

### 4.8 Opacity tokens (there are none — these are the literals)

| Value | Applied to | Source |
|---|---|---|
| `0.45` | `.om-btn:disabled`, `.option-menu-trigger:disabled`, `input[type=range]:disabled`, `.setting-action button:disabled`, `.lod-select-value:disabled` | `controls.css:47,224,300,428`, `areas/performance.css:264` |
| `0.4` | `.om-icon-btn:disabled`, `.segmented > button:disabled:not(.selected)`, option item `aria-disabled` | `controls.css:74,208,247` |
| `0.5` | `.switch-button:disabled`, `.keychron-key:disabled` | `controls.css:177`, `areas/keychron.css:8` |
| `0.55` | `.switch-row[data-state="na"]`, `.wooting-key:disabled` | `instrument.css:111`, `areas/advanced.css:350` |
| `0.35` | `.stepper-slider-inputs > button:disabled` | `controls.css:320` |
| `0.7` | device ⋯ trigger at rest, focus-ring accent alpha, dialog backdrop | `home.css:109`, `tokens.css:102`, `controls.css:464` |
| `0.85` | add-device showcase active image | `home.css:149` |
| `0.8` | keychron selected-key `small` | `areas/keychron.css:15` |
| `0.24` | ASCII field base alpha (`ALPHA`) | `shared/ascii.ts:15` |
| `0.6` | hardware-test/bridge upload progress? no — dialog backdrops | `controls.css:464` |

---

## 5. Motion

### 5.1 Duration & easing tokens (`tokens.css:22-25`)

| Token | Value |
|---|---|
| `--ease` | `cubic-bezier(0.2, 0.7, 0.2, 1)` |
| `--t-fast` | `120ms` |
| `--t-base` | `180ms` |
| `--t-slow` | `260ms` |

Fractional-bezier exceptions (copied verbatim, they are not `--ease`):

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`shell.css:307`)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`shell.css:104`)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`areas/pages.css:31,44,45`)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`home.css:147` — the add-device crossfade)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`admin.css:83`)

### 5.2 Every `@keyframes`, verbatim

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`controls.css:465-468`; applied `dialog[open] { animation: om-dialog-in var(--t-base) var(--ease) both; }` `controls.css:463`)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`shell.css:114`; applied to `.om-bridge-pop`, 140ms ease-out)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`shell.css:193-196`; applied to `.apply-bar` at `var(--t-slow)`, `.toast` at `var(--t-base)`, `.om-help` at `var(--t-base)` — `shell.css:175,210,253`)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`device.css:61`; applied `.om-device-body { animation: om-fade var(--t-base) var(--ease) both; }` `device.css:58`)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`shell.css:308`; 234ms with the custom bezier above, per-row `--ascii-delay`)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`areas/pages.css:73-74`)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`admin.css:85` — admin dashboard only, do not port into the control panel)

### 5.3 The ASCII sweep, precisely

CSS alone does not explain it; JS computes per-row alpha and delay (`src/shared/ascii.ts`):

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`ascii.ts:9-11`)

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`ascii.ts:122-130`)

Each row gets `style={{ "--ascii-a": alpha, "--ascii-delay": "<delay>ms" }}` (`AsciiField.tsx:42`). So "520ms staggered top-down" decomposes as: per-row travel 234ms, stagger window 286ms, total 520ms. The `om-ascii-field` element is keyed by theme (`AsciiField.tsx:38`), so changing theme remounts the field and replays the sweep — that is the "sweep on load and on theme change" behaviour.

Row alpha (fades below the middle, base 0.24):

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`ascii.ts:15-16,88-91`)

Field geometry: ramp `" .:-=+*#%@"`, 40 rows, 24–104 columns, 42% of viewport width, cell width `11 * 0.6`, cell aspect `0.43`, glow origin `(1.02, −0.04)`, reach `0.62`, glow power `1.1`, noise grid 14 columns (`ascii.ts:3-24`). Row style: `height: 15.4px`, `font-size: 11px`, `font-weight: 500`, `line-height: 15.4px`, `color: rgb(var(--accent-rgb) / var(--ascii-a))`, `white-space: pre`, `font-variation-settings: normal` (`shell.css:299-306`). Overflow: `.om-ascii { position:absolute; inset:0; z-index:0; overflow:hidden; pointer-events:none; user-select:none; content-visibility:auto }` (`shell.css:296`), field anchored top-right with `direction: ltr`; in RTL it flips to the left and `scaleX(-1)` (`shell.css:297-298`).

### 5.4 Transition inventory (what animates, and how fast)

| Element | Transition | Source |
|---|---|---|
| Shell grid (sidebar collapse) | `grid-template-columns var(--t-slow) var(--ease)` | `shell.css:12` |
| Buttons | `background, color, opacity` × `var(--t-fast)` | `controls.css:44` |
| Icon buttons | `background, color` × `var(--t-fast)` | `controls.css:71` |
| Switch track | `background var(--t-base)` | `controls.css:162` |
| Switch thumb | `transform var(--t-base)` | `controls.css:171` |
| Segmented key | `color, background` × `var(--t-fast)` | `controls.css:204` |
| Option trigger chevron | `transform var(--t-fast)` (rotate 180° when open) | `controls.css:221-222` |
| Disclosure chevron | `transform var(--t-base)` (rotate 45° → −135°) | `controls.css:365-367` |
| Nav row / device row / tab / crumbs | `background, color` × `var(--t-fast)` | `shell.css:44,62`, `device.css:50`, `device.css:32` |
| Shelf dot | `width, background` × `var(--t-base)` | `home.css:38` |
| Shelf device block | `background, box-shadow` × `var(--t-base)` | `home.css:56` |
| Shelf render (hover lift) | `transform var(--t-slow)`; hover = `translateY(-4px) scale(1.02)` | `home.css:102,105` |
| Add-device crossfade | `opacity 900ms var(--ease)` | `home.css:147` |
| Theme tile | `box-shadow var(--t-fast)` | `settings.css:24` |
| Feature tile | `background, box-shadow` × `var(--t-base)`; icon also `color` | `instrument.css:83,120` |
| Polling bar `::before` | `background, box-shadow` × `var(--t-base)` | `instrument.css:156` |
| Help launcher | `transform, background` × `var(--t-base)`; hover `translateY(-2px)` | `shell.css:236,238` |
| Toast leaving | `opacity, transform` × `var(--t-base)`; `translateY(6px)` | `shell.css:212` |
| Profile disclosure | `max-height var(--t-slow)` | `areas/library.css:48` |
| Offline banner | `opacity, transform` × `var(--t-base)` | `platform/offline-banner.css:22` |

Rule of thumb to reproduce: **120ms for colour/background hovers, 180ms for anything that moves or fades in, 260ms only for layout-scale changes (sidebar width, bars/toasts rising) and 260ms for the shelf render lift.** Nothing is springy, nothing overshoots, nothing loops.

### 5.5 Reduced motion

Two independent switches, both must be respected:

1. **User preference** → `.reduce-interface-motion` class on `.om-shell` (`App.tsx:174`, from `preferences.reducedMotion`). Global kill switch:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`base.css:49-54`)

2. **OS preference** → identical blanket rule under `@media (prefers-reduced-motion: reduce)` (`base.css:55-62`).

Plus component-level opt-outs that exist because the blanket 1ms rule would still flash a transform:
- `.om-bridge-pop { animation: none }` for both switches (`shell.css:115-116`)
- `.om-help { animation: none }` (`shell.css:255`)
- `.om-ascii-row { animation: none }` (`shell.css:309-310`)
- `.switch-row`, `.switch-row-icon`, `.rate-slider-buttons > button::before { transition: none }` (`instrument.css:176`)
- `.profile-disclosure-body`, `.profile-summary-chevron { transition: none }` (`areas/library.css:251-253`)
- `.offline-banner { transition: none }`, both `html:has(.reduce-interface-motion) .offline-banner` and the media query (`platform/offline-banner.css:30-33`)
- `.adm-pulse::after { animation: none }` (`admin.css:84`)

JS also gates the sweep itself so it does not even mount: `asciiSweepRuns({ reducedMotion, prefersReducedMotion })` returns `!reducedMotion && !prefersReducedMotion` (`ascii.ts:132-134`, `AsciiField.tsx:35`). And page scroll uses `behavior: preferences.reducedMotion ? "auto" : "smooth"` (`App.tsx:116`).

Default value of `reducedMotion` is `false`, but on first load it is seeded from `systemPrefersReducedMotion()` (`interface-preferences.ts:120-121,86-94`).

---

## 6. Breakpoints, containers, density

### 6.1 Media-query breakpoints actually used

| Width | What changes | Source |
|---|---|---|
| `1280px` | Hardware-test / pages layout collapse | `areas/pages.css:222` |
| `1180px` | Overview grid → 1 column; performance layout → 1 column + non-sticky sidebar; DPI card lift-off column 220px; macro step re-flow; `#pulsar-advanced` → 1 column | `device.css:133-137`, `areas/performance.css:344-350`, `areas/advanced.css:322-324`, `areas/library.css:225-234` |
| `1080px` | Admin bento 4 → 2 columns (out of scope) | `admin.css:139-147` |
| `1050px` | Pages layout | `areas/pages.css:229` |
| `900px` | DPI card → single column; lift-off becomes a top-divided block; hardware test? | `areas/performance.css:351-357` |
| `720px` | Card flow → 1 column; `#pulsar-advanced` 1 column; MChose macro step 2 columns | `instrument.css:177-179`, `areas/advanced.css:248` |
| `700px` | Keyboard/debug grids → 1 column; capture dialog full-width | `areas/advanced.css:325-340` |
| `680px` | Button remap rows, hits-test body → 1 column | `areas/buttons.css:209-217` |
| `640px` | Profile rows wrap; icon buttons become 44×44; assignment card 2 columns; disclosure padding | `areas/library.css:235-250` |
| `560px` | DPI editor row; hardware-test? | `areas/performance.css:358` |
| `pointer: coarse` | Touch targets → `min-height: 44px` on key/button-map controls | `areas/buttons.css:218-220` |

### 6.2 Container queries (the responsive system that matters)

The device page is a **named container**, not a media query, so the rail reacts to the page box rather than the window:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(`device.css:1`)

| Condition | Effect | Source |
|---|---|---|
| `@container om-device (min-width: 760px)` | layout becomes `220px minmax(0,1fr)`; rail becomes sticky at `top: var(--page-top)`; art fills rail width | `device.css:22-26` |
| `@container om-device (min-width: 1000px)` | layout becomes `280px minmax(0,1fr)` | `device.css:27-29` |
| `@container om-device (max-width: 560px)` | setup figures 4 → 2 columns, row-gap 16px, odd figures lose their divider | `device.css:128-131` |
| `@container (max-width: 850px)` | button map body 1 column, stage first, list 2 columns | `areas/buttons.css:185-190` |
| `@container (max-width: 640px)` | superstrike rows 1 column | `areas/buttons.css:191-196` |
| `@container (max-width: 440px)` | button map becomes a 2-column label grid, dots 20px, connector lines hidden | `areas/buttons.css:197-208` |
| `container-type: inline-size` | `.wooting-map`, `.keychron-board` (key sizing via `--u: calc(100cqw / var(--kw))`) | `areas/advanced.css:343`, `areas/keychron.css:6` |

The contract also records the *thresholds* as data: `railWideFrom: 1000`, `railMediumFrom: 760` (`visual-contract.json:15-16`).

### 6.3 Container widths

| Container | Width | Source |
|---|---|---|
| Page content box | `min(1160px + 2×32px)` = 1224px outer, content ≤ 1160px | `shell.css:139`, `tokens.css:35` |
| Settings page | `max-width: 880px` | `settings.css:1` |
| Devices home | `max-width: 1720px` | `home.css:2` |
| Performance sidebar | `260px` | `device.css:98` |
| Hardware-test sidebar | `260px` | `areas/pages.css:3` |
| Device rail | `220px` / `280px` | `tokens.css:36-37` |
| Shelf card | `minmax(280px, 330px)` | `home.css:12` |
| Option menu | `min-width: 160px`, list `max-width: 320px` | `controls.css:210,228` |
| Dialog | `min(560px, 100vw − 48px)` | `controls.css:453` |
| Shortcut dialog | `min(480px, 100%)` | `areas/library.css:91` |
| Toasts / help / bridge pop | `380px / 380px / 300px` (each capped to viewport) | `shell.css:202,246,101` |
| Apply bar | `min(680px, 100% − 48px)` | `shell.css:168` |
| Admin content | `1320px` (out of scope) | `admin.css:52` |

Minimum supported viewport: `body { min-width: 320px }` (`base.css:8`); the real product needs a `900 × 600` window (`AGENTS.md:52`). Do not design below 320px.

### 6.4 Density

There is exactly **one density**, tuned tight: 36px nav rows, 40px minimum rows, 32px controls, 13px body, 12px meta, 16px panel padding, 16px gaps, 2px list gaps, 3px segmented padding. Nothing is "comfortable"/"compact" swappable — no density preference exists in `InterfacePreferences` (`interface-preferences.ts:37-47`).

---

## 7. Interaction states (global rules)

### 7.1 Focus

- Global: `:focus { outline: none }` + `:focus-visible { box-shadow: var(--focus) }` (`base.css:32-33`). The ring is never removed, and it is drawn with `box-shadow`, not `outline`, so it never affects layout.
- Inputs/textarea/select get the same ring explicitly (`base.css:34`).
- Range inputs: the *track* gets no ring; the *thumb* gets `box-shadow: var(--focus)` (`controls.css:297-299`).
- Elements whose box-shadow is already used for "raised" styling get an **outline** ring instead so the two do not collide: bridge status line (`shell.css:93`), help launcher (`shell.css:240`), device-block hit area (`home.css:71`), help list buttons (`shell.css:272`).
- A selected tab must not lose focus: `.om-tab.is-active { box-shadow: var(--key-shadow) }` then `.om-tab:focus-visible { box-shadow: var(--focus) }`, and a test asserts the focus rule comes **after** the active rule in source order (`device.css:54-56`, `visual-contract.test.ts:92-97`).
- Menu items suppress the ring and use a surface fill instead: `.option-menu-list li:hover, .option-menu-list li:focus-visible { background: var(--surface-3); color: var(--text-1); box-shadow: none; }` (`controls.css:244`).

### 7.2 Hover

| Pattern | Rule |
|---|---|
| Ghost wash | `background: var(--glint); color: var(--text-1)` — nav rows, icon buttons, tabs, crumbs, menu triggers, dismiss buttons (`shell.css:46,64,92,163,187,224`, `controls.css:58,73`, `device.css:32,53`) |
| Raised → raised-hover | `background: var(--btn-hover)` — buttons, option trigger, LOD select, keychron keys (`controls.css:46,223`, `areas/performance.css:263`, `areas/keychron.css:11`) |
| Surface step-up | `background: var(--surface-3)` — menu items, help rows, theme? no (theme tiles only change their ring) (`controls.css:244`, `home.css:128`, `shell.css:271`) |
| Primary hover | `background: color-mix(in srgb, var(--accent) 88%, white)` (a literal 88/12 tint **toward white**, so it lightens in every theme, including light) (`controls.css:54-56`, `shell.css:189`) |
| Danger-solid hover | `filter: brightness(1.08)` (`home.css:135`) |
| Divider emphasis | `text-decoration-color: var(--line-3)` → `var(--text-2)` on links (`shell.css:157-158`) |
| Ring emphasis | theme tile `inset 0 0 0 1px rgb(var(--tint-rgb) / 0.25)` (`settings.css:26`) |

Never use `opacity` on hover, never change layout, never scale text. The only hover *transform* in the product is the shelf render lift (`home.css:105`) and the help FAB lift (`shell.css:238`).

### 7.3 Active / selected

| Concept | Styling | Source |
|---|---|---|
| Selected segment key | `background: var(--key); box-shadow: var(--key-shadow); color: var(--text-1)` | `controls.css:207` |
| Selected tab | same key treatment; its icon turns accent | `device.css:54-55` |
| Active nav row | `background: var(--surface-2); color: var(--text-1); box-shadow: var(--lit)`; icon accent | `shell.css:47,50` |
| Active sidebar device | `background: var(--surface-2); box-shadow: var(--lit)` | `shell.css:65` |
| Switch on | track `background: var(--accent); box-shadow: none`; thumb `translateX(16px)`, `background: var(--on-accent)`, colour accent, no shadow | `controls.css:174-175` |
| Chip on | key treatment + a 6px accent dot before the label | `controls.css:130-131` |
| Rate button on | key treatment + 2px×14px accent underline `::after` | `controls.css:342-343` |
| Polling bar on | `background: var(--accent)` + `0 0 14px rgb(var(--accent-rgb)/0.55)` | `instrument.css:160-164` |
| Feature tile on | `radial-gradient(120% 90% at 0% 0%, rgb(var(--accent-rgb)/0.16), transparent 70%)` over `--surface-2`, accent 0.35 hairline, accent 0.7 glow; label → `--text-1`; icon gets accent 0.18 fill + accent 0.3 ring | `instrument.css:102-109,123-127` |
| Theme tile active | `box-shadow: inset 0 0 0 2px var(--accent)` | `settings.css:27` |
| Menu item selected | `color: var(--text-1); font-weight: 600` + 6px accent dot after | `controls.css:245-246` |
| Keychron selected key | `background: var(--accent); color: var(--on-accent); box-shadow: none` | `areas/keychron.css:14` |
| Staged (unsaved) card | `box-shadow: var(--lit), inset 0 0 0 1px var(--accent-line)` | `controls.css:386` |

Note the recurring "selected = raised key, active icon = accent" split: a selected surface is *neutral raised*, and only the icon/dot/underline carries the accent. The one exception is a fully accent-filled selected key (keychron, switch-on).

### 7.4 Disabled

- Never `color: var(--text-4)` alone; always opacity + `cursor: default`.
- `0.45` for text buttons, option triggers, range inputs, LOD selects; `0.4` for icon buttons and unselected segmented keys; `0.5` for switches; `0.35` for stepper ±; `0.55` for the "N/A" feature tile.
- `button:disabled { cursor: default }` globally (`base.css:24`).
- A control that is unsupported (not just temporarily disabled) gets its **own** rendering: `.switch-button.is-na` becomes an auto-width pill showing "N/A" at `--fs-small`/600 (`controls.css:178-179`, `ui.tsx:41-42`), and the feature tile `data-state="na"` is `opacity: 0.55` (`instrument.css:111`).

### 7.5 Selected/checked semantics in markup

State is expressed with real ARIA, not classes alone: `role="switch" aria-checked` (`ui.tsx:35-36`), `aria-pressed` on segments/rate buttons/theme tiles (`ui.tsx:159`, `ui.tsx:555`, `InterfaceSettings.tsx:164`), `role="listbox"/"option" aria-selected` for option menus (`ui.tsx:273,293`), `aria-current="page"` on nav (`AppSidebar.tsx:60`). Visual classes mirror those attributes. Reproduce both.

### 7.6 Text selection & interaction chrome

- `body { user-select: none }` so dragging sliders doesn't paint blue highlights; `input, textarea, [contenteditable="true"], [role="alert"], [role="status"] { user-select: text }` (`base.css:63-65`).
- Scrollbars: `scrollbar-width: thin; scrollbar-color: var(--line-3) transparent`; WebKit `10px` track, thumb `--line-3` radius `10px` with a `3px` transparent border and `background-clip: content-box` (`base.css:36-39`).
- The shelf track hides its scrollbar entirely and uses scroll-snap (`home.css:17-22`).

---

## 8. `visual-contract.json` — what it enforces

The file is a tiny, hand-written JSON of the numbers shared with the (now-deleted) Desktop renderer, and the test parses **`tokens.css` itself** with a regex, then asserts equality. It is a drift guard, not a theme file.

`src/styles/visual-contract.json`:

> _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
(condensed formatting only; values are exact, `visual-contract.json:1-64`)

The five tests (`visual-contract.test.ts`):

1. **Shell / page / rail geometry** (`:28-43`): `--sidebar-w, --sidebar-w-collapsed, --sidebar-inline, --nav-h, --nav-inline, --nav-icon, --page-x, --page-top, --content-w, --rail-w, --rail-w-medium, --rail-gap, --rail-art-inset, --rail-art-stacked` must parse as integer px and equal the JSON. This is why the test's `px()` helper **rejects `rem`** (`:21-26`) — the design system is px-based end to end.
2. **Tabs / panels / controls** (`:45-66`): the tab well, panel padding/gap, row minimum, control height, switch dimensions, `radii` array order `[r-xs, r-sm, r-md, r-lg]`, and every font-size token.
3. **Dark and light palettes** (`:68-80`): `ink-0, ink-1, text-1..4, accent` must equal the hex strings, and `tint-rgb` must equal the space-joined array (`"214 228 240"`). Only Emerald-default and Light are pinned — the other 11 themes are free to change.
4. **Material rules** (`:82-90`):
   - `--ground` **must** be exactly `var(--ink-1)`;
   - `.om-panel.is-lit` **must not** contain `radial-gradient` or `var(--sheen)`;
   - it **must** contain `linear-gradient(180deg, rgb(var(--accent-rgb) / 0.07), transparent 50%)` and `linear-gradient(var(--surface-1), var(--surface-1)), var(--ink-1)`.
   This pins the featured-panel material to native-gradient-only (no conic/radial, no blur), so it stays cheap and flat.
5. **Font rules** (`:99-110`): DM Sans self-hosted from `/fonts/DMSans-Variable.ttf`, the TTF is exactly **240,164 bytes**, the OFL file must contain "SIL Open Font License", `--font-sans` must start with `"DM Sans"`, `--font-opsz` must be exactly `"opsz" 14`, and `index.html` must **not** reference `family=DM+Sans` (i.e. DM Sans may never be loaded from Google Fonts).

What it does **not** enforce (so a port can drift here): any non-Emerald theme, spacing outside the listed tokens, shadows, motion, z-index, and the `navGap`/`iconStroke`/`railWideFrom`/`nameSize`/`nameLine`/`tabWellRadius`/`tabRadius` values — those appear in the JSON but are **not** asserted against any token, because no CSS custom property exists for them (they are hard-coded in `shell.css:37` (`gap: 11px`), TSX (`strokeWidth={1.8}`), and `device.css:13` (`line-height: 28px`)).

---

## 9. Iconography

**Library:** `lucide-react` `^1.43.0` (`package.json` dependencies), rendered through Preact compat (`package.json` depends on `preact`, not `react`). No custom icon font, no sprite sheet, no SVGs in `src/` other than the two brand/battery components.

**Stroke width:** **1.8** is the house default and appears as a literal `strokeWidth={1.8}` on nav icons (`AppSidebar.tsx:45`), feature icons (`ui.tsx:117`), card glyphs (`CardSlot.tsx:82`), the language globe (`InterfaceSettings.tsx:185`), the pending-bar pen (`PendingBar.tsx:29`). It is also in the contract as `"iconStroke": 1.8` (`visual-contract.json:9`) — but note nothing asserts it, and it is not a CSS variable.

Deviations, all deliberate:

| Stroke | Where | Source |
|---|---|---|
| `1.8` | default (nav, feature tiles, card glyphs, globe, pen) | see above |
| `1.9` | `CircleHelp` (help FAB), `Download` (unsupported notice) | `HelpPanel.tsx:56`, `UnsupportedNotice.tsx:17` |
| `2` | `ChevronLeft/Right` (sidebar toggle), `X`, `ChevronDown` (help rows), `ExternalLink`, toast glyphs (`strokeWidth="2"`, hand-drawn paths) | `AppSidebar.tsx:196`, `HelpPanel.tsx:56,78,91`, `Toasts.tsx:36,71,87` |
| `2.2` | `ChevronDown` inside `OptionMenu` (size 14), `Minus`/`Plus` in `StepperSlider` (size 14) | `ui.tsx:267,421,445` |
| `3.4` | `Check` inside the 16px switch thumb (size 10) — a 3.4 stroke on a 10px glyph so it reads at 10px | `ui.tsx:45` |
| `1.4` | custom `BatteryIcon` shell stroke | `controls.css:140` |
| `1.6` | custom `BatteryIcon` "dead" cross | `controls.css:145` |

**Sizes** (bound by CSS, not props — the `lucide` `size` prop is mostly unused, and `svg { display:block; flex:none }` is global at `base.css:26-27`):

| Context | Size | Source |
|---|---|---|
| Nav icon | `17px` (`--nav-icon`) | `tokens.css:32`, `shell.css:48` |
| Button icon | `15px` | `controls.css:48` |
| Large-button icon (help links) | `14px` | `shell.css:286` |
| Icon button | `16px`, `overflow: visible` | `controls.css:75` |
| Badge icon | `12px` | `controls.css:87` |
| Tab icon | `15px` | `device.css:52` |
| Stat / device-fact icon | `15px`, colour `--text-3` | `controls.css:135`, `device.css:16` |
| Card glyph icon | `16px` | `instrument.css:54` |
| Feature-tile icon | `15px` | `instrument.css:122` |
| Switch thumb check | `10px` | `controls.css:173` |
| Crumb chevron | `13px` | `device.css:33` |
| Toast icon / action / dismiss | `18px` / `13px` / `14px` | `shell.css:213,222,225` |
| Help launcher | `20px` | `shell.css:241` |
| Help row chevron | `15px` | `shell.css:273` |
| Apply-bar icon | `17px` | `shell.css:178` |
| Hardware-test head glyph / ready glyph | `17px` / `28px` | `areas/pages.css:12,23` |
| Device ⋯ menu item icon | `15px` | `home.css:127` |
| Language globe | `16px` | `settings.css:45` |
| Battery (custom) | `22 × 11px` (18 × 9 in sidebar/status contexts) | `controls.css:139`, `shell.css:83`, `device.css:124` |

**Colour:** always `currentColor`. At rest icons are `--text-3`; inside a hovered row they go `--text-2`/`--text-1`; when their row is active they go `--accent` (`shell.css:48-50`, `device.css:55`). Status icons take the status colour (`--ok`/`--bad`/`--warn`/`--info`).

**Custom `BatteryIcon`** (`ui.tsx:573-624`): `viewBox="0 0 30 15"`, classes drive state rather than props: `.battery-shell` (fill none, stroke currentColor, 1.4, opacity 0.7), `.battery-cap` (fill currentColor, 0.7), `.battery-track`, `.battery-fill`, `.battery-bolt`, `.battery-dead` abstracted into `is-ok | is-charging | is-low | is-dead | is-unknown` (`controls.css:139-152`). Fill width is computed by `batteryFillWidth(level)` (`shared/battery-icon.ts`). Charging uses an SVG `<mask>` to knock the bolt out of the fill (`ui.tsx:593-608`). Reproduce the state classes, not the geometry, if you only need the look.

**Feature-icon mapping** is content-driven: a `[RegExp, LucideIcon][]` table maps setting ids to icons (`motion-sync→Activity`, `angle-snap→Ruler`, `ripple→Waves`, `slamclick→MousePointerClick`, `jitter→AudioWaveform`, `glass→Gem`, `max-fps→Gauge`, `led-lift-off→LightbulbOff`, `handed→Hand`, `lift-off|lod→ArrowUpFromLine`, `debounce→Timer`, `mistouch|wheel-guard→ShieldCheck`, `combination→Combine`, `turbo|hyper→Zap`, `performance-mode→Rocket`, `long-range→Radar`, `wheel-accel→Gauge`, `haptic→Vibrate`, `sensor|cpi|dpi→Crosshair`) (`ui.tsx:52-78`).

**Social/brand SVGs** are hand-inlined, fill-only (no stroke): Discord `viewBox="0 0 126.644 96"`, X/Twitter `viewBox="0 0 1200 1227"`, GitHub/Star `viewBox="0 0 16 16"` (`src/shared/social-links.tsx:8-38`). Sizes via CSS: Discord `18×14`, `16×12` in the help panel (`shell.css:287,290`).

---

## 10. Token → Tailwind v4 `@theme` mapping

Mechanics to use in the new codebase (Tailwind v4):

- Put defaults in `@theme { … }` (these emit CSS variables on `:root` plus utilities).
- Put **theme overrides** in a plain rule, **not** inside `@theme`:
  > _Source excerpt omitted (clean-room: OpenMouse is AGPL-3.0). Read it at the file:line cited here, in the OpenMouse repo at the pinned commit._
  Utilities compile to `background-color: var(--color-surface-1)`, so re-declaring the variable on an ancestor retints the subtree — the exact trick OpenMouse relies on for its theme tiles.
- Do **not** put alpha-mixed surfaces in `@theme` as `rgb(var(--tint-rgb) / 0.035)` *and* also define `--color-*` on the theme selector twice; keep one definition site per theme.
- Tailwind v4 has no z-index or duration theme namespace; keep those as plain custom properties and use arbitrary values (`z-[var(--z-toast)]`, `duration-[var(--duration-fast)]`).

| OpenMouse token | Value | Tailwind v4 name | Notes |
|---|---|---|---|
| `--ink-0` | theme | `--color-ink-0` | → `bg-ink-0`, `text-ink-0` |
| `--ink-1` | theme | `--color-ink-1` | |
| `--ground` | `var(--ink-1)` | `--color-ground` | keep as alias so the "ground" concept survives |
| `--solid-1` | theme | `--color-solid-1` | |
| `--solid-2` | theme | `--color-solid-2` | |
| `--surface-1..4` | derived | `--color-surface-1` … `--color-surface-4` | translucent over `ink-1` |
| `--well` | derived | `--color-well` | |
| `--glint` | derived | `--color-glint` | |
| `--line-1..3` | derived | `--color-line-1` … `--color-line-3` | → `border-line-1`, `divide-line-1` |
| `--text-1..4` | theme | `--color-text-1` … `--color-text-4` | |
| `--accent` | theme | `--color-accent` | |
| `--accent-rgb` | theme triple | `--accent-rgb` (plain, outside `@theme`) | triples are not colours; keep as a plain var so `rgb(var(--accent-rgb) / .12)` still works |
| `--tint-rgb`, `--shade-rgb` | theme triples | `--tint-rgb`, `--shade-rgb` (plain) | same reason |
| `--on-accent` | theme | `--color-on-accent` | |
| `--ok` | theme | `--color-ok` | DaisyUI `success` |
| `--bad` | theme | `--color-bad` | DaisyUI `error` |
| `--warn` | theme | `--color-warn` | DaisyUI `warning` |
| `--info` | theme | `--color-info` | DaisyUI `info` |
| `--discord` | `#5865f2` | `--color-discord` | brand only |
| `--accent-soft` | derived | `--color-accent-soft` | |
| `--accent-line` | derived | `--color-accent-line` | |
| `--radius-xs/sm/md/lg` (from `--r-*`) | 3/6/10/14 | `--radius-xs`, `--radius-sm`, `--radius-md`, `--radius-lg` | Tailwind's own namespace: gives `rounded-md` etc. **Rename `r-*`→`radius-*`.** |
| `--font-sans` | DM Sans stack | `--font-sans` | same namespace name in v4 |
| `--font-mono` | JetBrains stack | `--font-mono` | |
| `--font-ascii` | Cascadia stack | `--font-ascii` | |
| `--font-opsz` | `"opsz" 14` | `--font-opsz` (plain) | apply via `[font-variation-settings:var(--font-opsz)]` on the app root |
| `--fs-title` | 22px | `--text-title` (+ `--text-title--line-height: 28px`) | |
| `--fs-h2` | 15px | `--text-h2` (+ LH 1.35) | |
| `--fs-body` | 13px | `--text-body` (+ LH 1.45) | |
| `--fs-meta` | 12px | `--text-meta` (+ LH 1.5) | |
| `--fs-small` | 11px | `--text-small` (+ LH 1.4) | |
| `--fs-figure` | 30px | `--text-figure` (+ LH 32px) | |
| `--fs-crumb` | 11px | `--text-crumb` | |
| `--fs-connection` | 12px | `--text-connection` | |
| (off-scale control size) | 12.5px | `--text-control` | the single most-used size in controls (`controls.css:42,217,255,265`) |
| (off-scale small figure) | 18px | `--text-figure-sm` | `.om-fig.is-sm` |
| (dialog / shelf title) | 16px | `--text-title-sm` | `.om-dialog-head h2`, `.om-device-block-name` |
| (base figure) | 28px | `--text-figure-base` | `.om-fig` |
| `--ease` | `cubic-bezier(0.2,0.7,0.2,1)` | `--ease-standard` | v4 `--ease-*` namespace |
| `--t-fast` | 120ms | `--duration-fast` (plain) | not a theme namespace |
| `--t-base` | 180ms | `--duration-base` (plain) | |
| `--t-slow` | 260ms | `--duration-slow` (plain) | |
| `--lit` | shadow | `--shadow-lit` | v4 `--shadow-*` |
| `--row` | shadow | `--shadow-row` | |
| `--inset-shadow` | shadow | `--shadow-well` | rename for meaning |
| `--key-shadow` | shadow | `--shadow-key` | |
| `--btn-shadow` | shadow | `--shadow-btn` | |
| `--primary-shadow` | shadow | `--shadow-primary` | |
| `--shadow-float` | shadow | `--shadow-float` | |
| `--focus` | shadow | `--shadow-focus` | also emit a `focus-visible:shadow-focus` utility |
| `--sheen` | gradient | `--background-image-sheen` | v4 `--background-image-*` → `bg-sheen` |
| `--btn`, `--btn-hover`, `--key` | gradient+colour | `--background-image-btn`, `--background-image-btn-hover`, `--background-image-key` | these are layered gradients, not colours |
| `--stage-light` | radial gradient | `--background-image-stage-light` | |
| `--chart-fill` | gradient | `--background-image-chart-fill` | unused upstream; either port or drop |
| `--sidebar-w` | 248px | `--spacing-sidebar` | v4 `--spacing-*` gives `w-sidebar`, `p-sidebar` |
| `--sidebar-w-collapsed` | 68px | `--spacing-sidebar-collapsed` | |
| `--sidebar-inline` | 10px | `--spacing-sidebar-inline` | |
| `--nav-h` | 36px | `--spacing-nav` | |
| `--nav-inline` | 10px | `--spacing-nav-inline` | |
| `--nav-icon` | 17px | `--spacing-nav-icon` | |
| (nav gap) | 11px | `--spacing-nav-gap` | hard-coded today |
| `--page-x` | 32px | `--spacing-page-x` | |
| `--page-top` | 28px | `--spacing-page-top` | |
| `--content-w` | 1160px | `--container-content` | → `max-w-content` |
| `--rail-w` | 280px | `--spacing-rail` | |
| `--rail-w-medium` | 220px | `--spacing-rail-md` | |
| `--rail-gap` | 16px | `--spacing-rail-gap` | |
| `--rail-art-inset` | 0px | `--spacing-rail-art-inset` | |
| `--rail-art-stacked` | 128px | `--spacing-rail-art` | |
| `--tab-well-h` | 40px | `--spacing-tab-well` | |
| `--tab-h` | 32px | `--spacing-tab` | |
| `--tab-pad` | 4px | `--spacing-tab-pad` | |
| `--tab-gap` | 4px | `--spacing-tab-gap` | |
| `--panel-pad` | 16px | `--spacing-panel` | |
| `--panel-gap` | 16px | `--spacing-panel-gap` | |
| `--row-min` | 40px | `--spacing-row` | |
| `--control-h` | 32px | `--spacing-control` | |
| `--switch-w` | 36px | `--spacing-switch` | |
| `--switch-h` | 20px | `--spacing-switch-h` | |
| `--switch-thumb` | 16px | `--spacing-switch-thumb` | |
| (shell grid) | — | `--breakpoint-*` not needed; page breakpoints belong in `--breakpoint-sm/md/lg/xl/2xl` if you keep them | real ones: 560/640/700/720/900/1180/1280 |
| z-index scale | 0,1,3,20,30,40,60,100,200 | `--z-ascii`, `--z-chrome`, `--z-shelf-top`, `--z-menu`, `--z-apply`, `--z-popover`, `--z-toast`, `--z-modal`, `--z-offline` | plain vars |
| `--mark-filter` | `none`/`invert(1)` | `--mark-filter` (plain) | used by `filter:` |
| `--light-a` | per theme | *omit* | dead token |
| `--discord` | `#5865f2` | `--color-discord` | |
| `--ease` (ASCII sweep) | `cubic-bezier(0.333333333333,1,0.666666666667,1)` | `--ease-sweep` | 234ms per row |

DaisyUI bridge (only if the new app uses DaisyUI themes):

| DaisyUI var | OpenMouse token |
|---|---|
| `--color-base-100` | `--color-ink-1` (page ground) — **not** `ink-0` |
| `--color-base-200` | `--color-surface-2` |
| `--color-base-300` | `--color-surface-3` |
| `--color-base-content` | `--color-text-1` |
| `--color-primary` / `--color-primary-content` | `--color-accent` / `--color-on-accent` |
| `--color-neutral` / `--color-neutral-content` | `--color-solid-2` / `--color-text-1` |
| `--color-success` / `-content` | `--color-ok` / `--color-ink-1` |
| `--color-warning` | `--color-warn` |
| `--color-error` | `--color-bad` |
| `--color-info` | `--color-info` |
| `--radius-box` | `--radius-md` (10px) |
| `--radius-field` | `--radius-sm` (6px) |
| `--radius-selector` | `--radius-xs` (3px) |
| `--border` | `0` — OpenMouse draws edges with `--shadow-lit`, so DaisyUI's 1px borders must be disabled or they will double the hairline |

---

## 11. Assets, licences, provenance

### 11.1 Fonts

| Asset | Size | Licence | Redistributable? | Notes |
|---|---|---|---|---|
| `public/fonts/DMSans-Variable.ttf` | 240,164 B | **SIL OFL 1.1** (`public/fonts/DM-Sans-OFL.txt:1-3`) | **Yes** | Google Fonts revision `5b35b7208dd4100571326fdf37f030b32a524232`, sha256 recorded in `public/fonts/DM-Sans-source.json:7`. Byte length is CI-enforced (`visual-contract.test.ts:103-104`). OFL requires the licence travel with the font — keep both files together. |
| `public/fonts/DM-Sans-OFL.txt` | 4,482 B | OFL 1.1 text | Yes | Must ship. |
| `public/fonts/DM-Sans-source.json` | 673 B | project file (AGPL) | Yes | Provenance record: revision, URL, sha256, bytes. |
| JetBrains Mono (Google Fonts CDN) | — | OFL 1.1 upstream | **Yes, but no licence copy in repo** | Loaded at runtime from `fonts.googleapis.com` (`index.html:10-11`). **Flag:** if the new app self-hosts it, add JetBrains Mono's OFL file; if it keeps the CDN, the app acquires a third-party network dependency that its CSP currently whitelists (`public/_headers`). Weights used: 400, 500 only. |
| Cascadia Mono | — | OFL 1.1 upstream | **Nothing redistributed** | Referenced by `--font-ascii` (`tokens.css:10`) and the ASCII field's 11/500 spec (`DESIGN.md:96-97`), but no file exists; it silently falls back to `ui-monospace`. To reproduce 1:1 on a machine without Cascadia Mono, either ship the OFL font (add its licence) or accept a different mono in the ASCII field. |

### 11.2 Icons

| Asset | Licence | Notes |
|---|---|---|
| `lucide-react` `^1.43.0` | **ISC** | Redistributable with attribution/licence text. The package's own licence must be carried if bundling. |
| Custom `BatteryIcon` (`ui.tsx:573-624`) | AGPL-3.0-or-later (project code) | Hand-authored; geometry is project work. |
| `DiscordIcon`, `TwitterIcon`, `GitHubIcon`, `StarIcon` (`shared/social-links.tsx:8-38`) | **Trademarks** — not freely licensable | These are brand logos. They are fine to use to *link to the services they represent*, but they are **not** AGPL/OFL/MIT content and cannot be treated as redistributable artwork. Flag for legal review if the new product is not an OpenMouse/OpenMouse-adjacent project. |

### 11.3 Brand / PWA assets

| Asset | Size | Origin / licence | Flag |
|---|---|---|---|
| `public/favicon-dark.svg` | 452 B | Project-authored mouse mark; hard-coded `#FFFFFF`, `#09090B`, and a fill `#69D28D` that is **not** the emerald accent `#5dde89` | AGPL (project). The hard-coded green is an asset-level one-off; do not "correct" it if copying the look exactly. |
| `public/favicon.ico` / `favicon-32.png` | 5,430 / 856 B | Derived from the same mark | AGPL |
| `public/apple-touch-icon.png` | 4,995 B (180×180) | Derived | AGPL |
| `public/icon-512.png` / `icon-512-maskable.png` | 16,032 / 12,917 B | Derived, PWA manifest icons (`manifest.webmanifest:12-35`) | AGPL |
| `public/logo.png` | 1,822 B | The sidebar brand mark, rendered at `14×21` (`shell.css:29`, `AppSidebar.tsx:182`) and `28×42` in standalone notices | AGPL. Not a font glyph — it is the mouse silhouette used as the wordmark accent. |
| `public/og-image.png` | 27,589 B | Social card, referenced by `index.html:26` from `openmouse.app/og-image.png` (external URL, not the local file) | AGPL |
| `public/news.json` | 279 B | Content data | AGPL |
| `public/firmware-manifest.json` | 25,009 B | Data | AGPL |

PWA chrome: `<meta name="theme-color" content="#09090b">` (`index.html:6`), `background_color`/`theme_color` `#09090b` (`manifest.webmanifest:9-10`). Note `#09090b` is **not** equal to any theme token (`ink-0` is `#08090a`, `ink-1` is `#0c0d0f`) — it is a one-off literal, and it is not updated when the theme changes (no code writes `theme-color`).

### 11.4 Device artwork — **not redistributable as-is**

`public/devices/` contains vendor product renders and one third-party diagram. The repo's own README is explicit (`public/devices/README.md`):

- Vendor renders "are usually copyrighted marketing assets" (`:61-64`).
- `logitech-pro-x-superlight-2c.png`, `logitech-pro-x2-superstrike.png`, `logitech-pro-x3-superstrike.png`, the three `logitech-g502*.png`, `logitech-g703.png`, `endgame-gear-op1-8k.png`, `endgame-gear-op1we.png`, `attackshark-r5-ultra.png`, Delux/Lingbao/M2-NEX assets and others each carry "**Confirm redistribution terms before including it in a public release package**" (`:66-98,110-116,128-132,145,174,177,183,193,197,211,218,222-228`).
- `public/devices/steelseries-rival-650-button-layout.svg` (56,385 B) comes from the **Rivalcfg** project docs and is **WTFPL v2** (`:12-16`) — permissive, redistributable, but keep the attribution note.
- `public/devices/logitech-mx-master-4.png` is a **line-art trace authored for the repo** with the trademark deliberately omitted (`:100-108`) — the safe pattern to copy.
- `public/devices/unknown-device.png`, `unknown-keyboard.png` are placeholders.

**Recommendation for a 1:1 clone:** do not copy `public/devices/*.png` into the new repo. Copy the *treatment* (`object-fit: contain`, absolutely positioned inside a stage, `drop-shadow(0 16px 20px rgb(var(--shade-rgb) / 0.45))`, the blurred contact ellipse) and substitute your own or licensed artwork. This is also why the production app serves device images from an R2 bucket (`public/devices/README.md:1-8`) rather than the bundle.

### 11.5 Audio

**No audio files exist.** Toast feedback is synthesised with the Web Audio API: sine oscillators, frequencies `659.25` (success), `523.25` (info), `392` (warning), `311.13` (error); error plays one tone, the others play `[base, base × 1.25]`; each tone ramps `0 → 0.3` gain in 20ms and decays exponentially to `0.0001` over 400ms, oscillator stops at 450ms, 160ms between tones (`src/platform/sound-manager.ts:38-53`). Nothing to license; nothing to copy except the preset table.

### 11.6 Everything else

- `public/_headers` — CSP/security policy. Relevant to a visual port only in that it whitelists Google Fonts for JetBrains Mono (`public/_headers:24-39`).
- `src/shared/ascii-golden.json` (18,033 B) — reference output from the Desktop's Rust ASCII generator, used by `ascii.test.ts`. Project data, AGPL.
- No images, sounds, or CSS frameworks are vendored in `src/`.

---

## 12. Reproduction checklist (concrete, in build order)

1. **Tokens first.** Port `tokens.css` verbatim (13 themes + geometry + derived materials). Do not "simplify" the surface/alpha system into solid hexes — the entire look is translucent tints over an opaque ground.
2. **Fonts.** Self-host DM Sans variable, `font-weight: 100 1000`, `font-display: swap`, and set `font-variation-settings: "opsz" 14` on the app root. Add the OFL file. Decide on JetBrains Mono (self-host → add licence) and Cascadia Mono (ship or accept fallback).
3. **Reset.** `box-sizing`, zero margins, `line-height: 1.45`, `font-synthesis: none`, antialiasing, `user-select: none` + text carve-outs, thin scrollbars, `::selection` accent 0.3, `:focus-visible { box-shadow: var(--focus) }`.
4. **Materials.** Implement the 6-layer system exactly: ground (`ink-1`) → panel (`sheen` + `surface-1` + `ink-1`, `lit`) → well (`well` + `inset-shadow`) → raised (`btn`/`key` + their shadows) → floating (`solid-1`/`solid-2` + `shadow-float`) → accent (`accent` + `on-accent`). Nothing gets a 1px border except true dividers.
5. **Controls.** Buttons 32px/6px, inputs in wells, segmented as a 3px-padded well with 28px keys, switch 36×20 with a 16px thumb and a 3.4-stroke 10px check, range 4px track + 14px thumb + 3px accent halo, focus ring as a 2px ink gap + 4px accent ring.
6. **Shell.** 248/68px sidebar, 36px nav rows, 1160px content in 28/32px page padding, ASCII field behind everything at z-0, floating apply bar at z-30.
7. **Motion.** 120/180/260 with `cubic-bezier(0.2,0.7,0.2,1)`; the four keyframes `om-dialog-in`, `om-pop-in`, `om-rise`, `om-fade`; ASCII sweep 234ms per row + 286ms stagger; honour both reduced-motion switches.
8. **Type discipline.** Sentence case, no uppercase labels, no positive tracking, tabular numerals everywhere a number can appear, `–` for unknown, no placeholder data.
9. **Verify.** Run the same checks the reference runs: greps for hex/`rgb(` literals in components, a geometry contract test, a font-bytes + OFL test, and a screenshot pass in Emerald, Light and NieR plus RTL.

### Quirks worth knowing before you copy

- `--fs-figure` is 30px but the base `.om-fig` is 28px; only `.om-setup-figure .om-fig` actually uses 30px (`controls.css:98`, `device.css:70`). `DESIGN.md:98` says "Figures 30".
- `.om-panel-head h2` is 15px while `.om-dialog-head h2` is 16px and `.om-help-head strong` is 15px/650 — headings are not one scale.
- The sidebar nav gap (11px) is a hard-coded literal, and it is in the contract JSON but has no token (`shell.css:37`, `visual-contract.json:7`).
- `navGap`, `iconStroke`, `railWideFrom`, `railMediumFrom`, `nameSize`, `nameLine`, `tabWellRadius`, `tabRadius` are contract-only values with no CSS variable — the test never checks them (`visual-contract.test.ts:28-66`).
- `--light-a` and `--chart-fill` are dead tokens; `glassIntensity` is a dead preference.
- `oled` exists in `tokens.css` and preferences but is missing from the pre-paint whitelist (`theme-init.js:26`) — an OLED user gets an emerald flash.
- `colorMode` is not a palette switch; the Light *theme* is.
- `admin.css` is a separate internal dashboard with its own palette, Instrument Sans/IBM Plex fonts, uppercase tracked labels and a 2.2s pulse loop. It deliberately violates the control-panel rules. Do not import it.
- `.control-shell` is applied to the shell but defined nowhere in CSS (`App.tsx:170`) — dead class.
