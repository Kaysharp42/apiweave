# Appearance and Themes

*APIWeave ships eight appearance choices and paints them across the whole window. This page covers the gallery on Settings › Appearance, the theme menu in the sidebar footer, what Follow system does, where the choice is stored, and why canvas status colours mean the same thing in every theme.*

## Prerequisites

- The app is open. No workflow is required: the theme belongs to the app, not to a workspace.

## The theme gallery

Open **Settings › Appearance**. The page has one card, **Theme**, whose description reads "Pick a theme. Follow system switches between Light and Dark with your OS." Inside it are eight tiles, each painting a miniature of the app in the theme it offers.

| Tile | What it is |
| --- | --- |
| **Follow system** | Split light and dark, with a line under the name reading **Now Light** or **Now Dark** for your current OS setting |
| **Light** | The light palette |
| **Dark** | The dark palette |
| **OLED** | The dark palette with true-black surfaces |
| **Mono** | A neutral, low-chroma dark palette |
| **Catppuccin Frappé** | The lightest of the three Catppuccin palettes |
| **Catppuccin Macchiato** | The middle Catppuccin palette |
| **Catppuccin Mocha** | The darkest Catppuccin palette |

![Settings › Appearance with its eight theme tiles and Dark selected](https://apiweave.app/media/screens/app-theme-gallery.webp)

The tiles behave like one radio group named **Theme**: one tile is chosen at a time, arrow keys move and apply, Space selects, and Tab leaves the group. The chosen tile carries a ring in the app's own accent colour and a check mark beside its name. The preview inside each tile is painted from that theme's own tokens, so a dark tile looks dark while the page around it stays in your current theme.

Choosing a tile applies the theme immediately. Nothing is staged and there is no Apply button.

![Cycling the app from Dark to Light to Catppuccin Mocha](https://apiweave.app/media/docs/app-theme-cycle.webp)

## The theme menu in the sidebar footer

The footer's theme button is the same preference without leaving the canvas. Its icon is a moon in a dark theme and a sun in a light one, and its tooltip reads **Theme: Catppuccin Mocha** for the current choice.

The menu opens above the button, headed **Theme**, and lists the same eight options in the same order. The current one is bold with a check mark, and the keyboard starts there. Arrow keys apply as they move and Escape keeps whatever is on screen; Enter or Space chooses and closes.

Both surfaces write the same stored value, so setting a theme in one place is reflected in the other.

## Follow system

**Follow system** is the default, including on a fresh install. It resolves to **Light** or **Dark** from your operating system's light or dark preference, and follows a change while the app is running: flip the OS setting and the window changes with it, without a restart.

The seven named choices are fixed. Choosing **Light** stays light when the OS is dark, and choosing any Catppuccin theme stays on that theme in either OS mode. Only **Light** is a light theme; every other named choice is dark-family.

## Where the choice is stored

The preference is saved twice, for two different jobs.

- The renderer stores it in `localStorage` under `apiweave:v1:themePreference`, with `themePreference` written beside it as an unversioned fallback. An unknown stored value falls back to `system`.
- The main process keeps its own copy in the app settings row `window.theme`. The renderer's `localStorage` is not readable from main, so the renderer reports the preference whenever the theme changes. Main stores the preference, not the resolved theme, so a **Follow system** user's next launch asks the operating system again rather than reusing yesterday's answer.

A small script in the page's head applies the stored theme before the first frame, so a dark-themed launch never flashes the operating system's light ground first. The script mirrors the renderer's storage key and its list of known themes, and the Content-Security-Policy allows exactly that script by hash. The native window's background and title-bar colours are painted to match from the same values, so the frame outside the page agrees with the page from the moment the window appears.

The choice is per-machine and per-installation, not per-workspace: switching workspaces never changes the theme.

## Status colours keep their meaning

The theme repaints chrome and surfaces. It does not repaint meaning, and the canvas is where that matters:

- **Green means passed**, never "selected" or "focused". A node or edge that turns green has completed a run successfully.
- **Red means failed.** A run in flight is amber, never green: an unfinished step must not look like a success it may not reach.
- **Selection is a neutral ink.** Inside the canvas the theme's accent is swapped for a neutral selection colour, so a selected node, the selection box, the connection line being dragged, handles on approach and focus outlines are all neutral rather than green. On every other surface the accent is the theme's own colour.

This is a fixed product rule, not a theme option: no theme can turn selection green or make a running node borrow a finished node's colour. The same rule is checked against every theme's colour values in the test suite.

## Troubleshooting

- **If the app opens light when you chose a dark theme**, the stored preference is missing or unrecognised, and the app fell back to **Follow system**. Choose the theme again on **Settings › Appearance**.
- **If the theme changes when your OS switches to dark mode**, the preference is **Follow system**. Pick a named theme to stop following the OS.
- **If the sidebar footer's theme menu looks different from the gallery**, it is the same eight options in a compact list; both write the same preference. Check the gallery's ring if in doubt.
- **If a selected node does not look green**, that is correct. Green on the canvas belongs to passed nodes; selection uses a neutral ink in every theme.

## Related

- [Tour of the App](app-tour.md#settings): every settings page and what it controls, including the sidebar footer.
- [The Canvas](canvas.md): what the canvas shows when a node passes or fails.
