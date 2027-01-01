# Tour of the App

*A map of the APIWeave window: the sidebar, the branch button, Home, tabs, canvas, right panel, status bar, the command palette, every keyboard shortcut, and every Settings page. Read this once to know where everything lives, then follow the linked page for any single screen.*

## Prerequisites

- APIWeave is installed and open, with at least one workspace. See [Workspaces](workspaces.md) if you have not created one.
- [Concepts](../getting-started/concepts.md) for the vocabulary of workflows, projects, environments, secrets and runs.

## Table of Contents

- [The window at a glance](#the-window-at-a-glance)
- [The sidebar](#the-sidebar)
- [Tabs](#tabs)
- [The canvas area](#the-canvas-area)
- [The right panel](#the-right-panel)
- [The status bar](#the-status-bar)
- [Home with no workflow open](#home-with-no-workflow-open)
  - [First-launch setup](#first-launch-setup)
  - [After an update](#after-an-update)
- [The command palette](#the-command-palette)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Settings](#settings)
- [Canvas settings](#canvas-settings)
- [Background settings](#background-settings)
- [Storage settings](#storage-settings)
- [About](#about)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## The window at a glance

The app has no top bar. Its three columns are the sidebar on the left, the tab bar and canvas in the middle, and the right panel when you open it. Chrome controls float over the canvas instead of taking a row of their own.

```text
+----------------+--------------------------------------+-------------+
| sidebar        | tab bar                              | right panel |
|  Home          +--------------------------------------+  Variables  |
|  Workflows     |            canvas toolbar            |  Functions  |
|  Projects      |                                      |  Runs       |
|  Agents        |                 canvas               |             |
|  Settings      |                                      |             |
|  Collapse      |                             Add nodes|             |
|  workspace     |                                      |             |
|  New workflow  |                                      |             |
|  Import        |                                      |             |
|  filter        |                                      |             |
|  list          |        [ status bar ]                |             |
|  footer        |                                      |             |
+----------------+--------------------------------------+-------------+
```

![The annotated app shell: sidebar, canvas mid-run, right panel and status bar](https://apiweave.app/media/screens/hero-window.webp)

## The sidebar

### The expanded column and the rail

The sidebar is 248px wide when expanded and 68px when collapsed to an icon rail. **Collapse** sits under the navigation rows; it becomes a single chevron in the rail, and its tooltip reads **Expand navigation**. `Ctrl+B` toggles it from anywhere in the window.

Three things change the sidebar without changing your preference:

- Below 1024px of window width the sidebar is always the rail. The desktop window cannot be dragged narrower than 800px, so this is mostly the [web interface](web-interface.md).
- Resting the pointer on the rail opens the full sidebar, with its list, over the canvas, and moving away closes it. **Keep open**, where **Collapse** otherwise is, makes it stay. Resting on the footer icons does not open it.
- In the rail, choosing **Workflows**, **Projects** or **Agents** opens the sidebar as a temporary overlay over the canvas, and Escape or a click outside closes it again. **Home** and **Settings** are the exceptions: each is a page in the middle column, and covering it with the sidebar would hide it, so they navigate instead.

Only **Collapse**, **Keep open** and `Ctrl+B` on a wide window change the saved preference. Hovering or a section click in the rail never costs you the rail you chose.

### Navigation rows

Five rows sit at the top of the sidebar, in this order:

| Row | What it opens |
| --- | --- |
| **Home** | The workspace's latest runs by project and workflow, in the middle column, with the workflow list beside it. A workspace opens here. See [Runs](runs.md#home-every-workflows-latest-runs). |
| **Workflows** | The workflow list for the current workspace |
| **Projects** | The project list, each project expandable into its workflows |
| **Agents** | The agent roster and its settings |
| **Settings** | The settings page in the middle column |

The selected row wears a raised plate and an accent-coloured icon. A small accent-coloured dot appears on **Settings** when a new release is available or a downloaded update is waiting to install; [Settings](#settings) and [Release and updates](../reference/release-and-updates.md) explain it.

### The sidebar header

Below the navigation rows, the sidebar header carries, in order:

1. The workspace button, which names the current workspace and, under it, the open branch of a git-tracked workspace, or else where the workspace lives. It opens the switcher for both. See [Workspaces](workspaces.md) and [Choose and switch branches](../guides/git-workflows.md#choose-and-switch-branches).
2. The section name — **Workflows** or **Projects**.
3. **New workflow** (or **New project** on the Projects section) and the **Import** menu.
4. A filter box, whose placeholder is **Filter workflows…** or **Filter projects…**. It matches workflow names and descriptions, and project names.

#### The branch button

In a git-tracked workspace, the button at the top of the sidebar shows the open branch. It turns violet when that branch is not the main one, and that is the only sign of the branch in the window. Click it, or press `Ctrl+Shift+B`, to open the switcher. It works from any page and with the sidebar collapsed. There you switch workspace, switch or create a branch, and on a branch other than main, choose **Review and merge**, **Update from main** or **Open pull request**. See [Keep Tests in a Git Repository](../guides/git-workflows.md#choose-and-switch-branches).

The **Import** menu adapts to the section:

| Section | Menu items |
| --- | --- |
| Workflows | **Workflow**, **HAR file**, **OpenAPI**, **cURL** |
| Projects | **Project (.aweproject)**, **HAR file**, **OpenAPI**, **cURL**, **Postman** |

The workflow import reads a workflow JSON file (the export dialog writes `<name>_<date>.json`); the project import reads a `.aweproject` bundle. For the specification-driven importers, see [Import OpenAPI, HAR, cURL and WSDL](import.md).

### Row menus and the hover strip

Every workflow and project row has two sets of actions.

The **hover strip** appears at the right end of the row on hover or keyboard focus. A workflow row offers **Export workflow**; a project row offers an agent launch button, **Open project** and **Export project**. Clicking a project row only expands or collapses it; **Open project** opens the project page, where **Run project** lives.

The **row menu** opens on right-click, or with `Shift+F10` or the ContextMenu key on a focused row.

| Workflow row menu | What it does |
| --- | --- |
| **Rename…** | Opens a prompt for a new name |
| **Duplicate** | Copies the workflow as `<name> (copy)` — `(copy 2)`, `(copy 3)` … when that name is taken — in the same workspace and project, and opens the copy. Run history, version history and snapshot baselines are not copied |
| **Move to project…** | Attaches the workflow to one of this workspace's projects |
| **Move to workspace…** | Relocates the workflow into another workspace; see [Workspaces](workspaces.md) |
| **Export…** | Opens the export dialog |
| **Delete workflow…** | Asks for confirmation, then deletes the workflow and its graph |

| Project row menu | What it does |
| --- | --- |
| **Open project** | Opens the project page: the run order, **Run project**, and its runs and reports; see [Projects](projects.md) |
| **Rename…** | Opens a prompt for a new name |
| **Move to workspace…** | Relocates the project, and its workflows, into another workspace |
| **Add workflow…** | Creates a workflow already assigned to this project |
| **Export…** | Opens the project export dialog |
| **Delete project…** | Asks for confirmation; only an empty project can be deleted, so move or remove its workflows first |

Delete is only ever in the menu, never one click from the row.

#### Reorder the lists

Drag a project, or a workflow outside a project, up or down its list; a line shows where it will land. **Move up** and **Move down** in the row menu do the same from the keyboard. The order is saved at once and belongs to the workspace: in a git-tracked workspace it is committed in `workspace.json`, so your teammates get it and each branch keeps its own. A new project or workflow appears at the top.

Under an expanded project, the order is the one the project [runs its workflows in](projects.md#ordering-workflows). While the filter has text in it, the filtered list cannot be reordered.

### The sidebar footer

The footer holds the app-wide controls:

| Control | What it does |
| --- | --- |
| **Tutorials** | Opens the bundled lesson library; see [In-App Tutorials](tutorials.md) |
| Theme button | Opens the eight-theme menu; its tooltip names the current theme. See [Appearance and Themes](appearance.md) |
| Version button (`v1.7.0`) | Opens the **About APIWeave** dialog |
| Git accounts button | Shows the avatar or initials of the account this workspace syncs as, and lists every signed-in GitHub and GitLab account |
| Git sync control | Says where this workspace's git history stands, and opens the actions for it; see [Git Workflows](../guides/git-workflows.md) |

The sync control is absent for a workspace whose history is not tracked.

## Tabs

Each open workflow is a tab above the canvas. The tab bar is the window's drag row on that screen, and it only appears when at least one tab is open.

| Element | Behaviour |
| --- | --- |
| Unsaved dot | A small dot before the name means a change is still waiting to save. It clears when the save lands. |
| Active tab | Carries an accent underline and accent text; `aria-selected` marks it for screen readers. |
| Close button | The `×` at the right of the tab; visible on the active tab and on hover. Middle-clicking a tab closes it too. |
| **Close** | The tab menu's first item, with its `Ctrl+W` label |
| **Close others** | Closes every other tab in this workspace |
| **Close to the right** | Closes the tabs after this one |
| **Close all** | Closes every tab in this workspace; tabs left open in other workspaces are untouched |

Open the tab menu by right-clicking a tab, or with `Shift+F10` or the ContextMenu key on a focused tab. Scroll arrows appear at the tab strip's ends when the tabs overflow.

`Ctrl+Tab` and `Ctrl+Shift+Tab` move between tabs, and `Ctrl+W` closes the active one. On macOS these stay on Control, because `⌘Tab` belongs to the system app switcher.

If a tab with unsaved changes is closed — by any of the above, by quitting, or by signing out — a dialog titled **Unsaved changes** asks **Save**, **Discard** or **Cancel**, once per such tab. **Cancel** stops the close and leaves every tab open. A pending auto-save is sent first, so the dialog only appears when auto-save is off or a save failed.

## The canvas area

The canvas fills the middle column under the tab bar. A floating toolbar at the top holds **Save**, undo and redo, grouping, the command palette, **Runs**, version history, **JSON**, **Import**, the environment picker, the agent launch button, recording, and **Run**. At narrower widths some of these fold into the **More actions** menu. The bottom-left corner has the zoom controls and the layout wand, which arranges the workflow in [Rows, Map or Line](canvas.md#arranging-a-workflow). The bottom-right corner has **Show panel** and the **Add nodes** button. The minimap sits in the bottom-right corner when **Show minimap** is on, and it is off by default.

For nodes, handles, editing, frames, notes, run controls and the full toolbar, see [The Canvas](canvas.md). For the node kinds and their fields, see the [Node Reference](nodes/README.md).

## The right panel

The right panel is a resizable column beside the canvas, opened with the **Show panel** button at the bottom-right of the canvas and collapsed with the **Collapse panel** button in its header. It has three tabs.

| Tab | What it shows |
| --- | --- |
| **Variables** | The workflow's own variables and the values its steps make available |
| **Functions** | The dynamic functions you can write into any field, with syntax and examples |
| **Runs** | This workflow's run history, and the run view for a selected run |

Selecting a run in **Runs**, or a jump from the canvas, opens the panel on that tab. See [Runs and Run History](runs.md) for the run list, run view and reruns, and [Visualization and Debugging](visualization-and-debugging.md) for variable provenance.

## The status bar

A small display-only bar floats at the bottom centre of the canvas. It reports two things and has no controls:

- **Run state**: **Running…**, **Last run passed**, **Last run failed**, **Last run cancelled** or **Last run interrupted**, followed by the duration once the run has finished. When a run left out steps that are not connected to Start, it begins with **1 step not connected** and takes the warning colour; a failed run stays red and says it after the result. The dot takes the run's status colour.
- **Save state**: **Saved**, **Unsaved changes**, **Saving…** or **Save failed**. The save state shows only while the canvas is in front.

On a page that covers the canvas, such as settings or the tutorial library, the bar shows only a run that is still going, with the name of its workflow.

Saving is a 700ms debounce after your last edit, plus a **Save** button on the toolbar and `Ctrl+S`, which both flush immediately. Auto-save is on by default; **Settings › Canvas › Auto-save** turns the debounce off, and `Ctrl+S` still writes at once. See [Saving and unsaved changes](canvas.md#saving-and-unsaved-changes).

## Home with no workflow open

With no workflow tab open, the middle column shows the workspace's **Home** page instead of a canvas, with the workflow list beside it. Choosing **Workflows** with no tab open keeps you on Home and shows the workflow list; opening a workflow from the sidebar or from Home shows the canvas. Home also carries these actions:

- **New workflow** is the primary action; it creates a workflow and opens its tab on the canvas.
- **Start tutorial**, or **Continue tutorial** once you have opened a lesson, goes to the lesson library.
- **Open from git…** clones a workspace repository; see [Git Workflows](../guides/git-workflows.md#open-a-workspace-from-git).

All three sit at the top of Home, beside the **Environment** picker; in a narrow window the tutorial and git buttons show as icons, named when you point at them. With no workflows yet, they move into the card in the middle of the page instead.

Home also has a row of shortcut hints below the runs: **New**, **Commands**, **Sidebar**, **Shortcuts**, and **Search** once there are workflows to search.

### First-launch setup

On a new install, while the workspace has no workflows, Home shows **Welcome to APIWeave**: **Open from git…**, **Start tutorial** and **New workflow**, then an **Optional setup** list. Every step is optional, in any order:

| Step | Opens | What the row shows |
| --- | --- | --- |
| Choose a theme | **Settings → Appearance** | The current theme |
| Connect an agent | **Settings → MCP server** | Server off, or on, and how many clients are configured or whether an entry is out of date. A configured client is not proof of a live connection. |
| Sign in to GitHub or GitLab | **Settings → Git accounts** | The signed-in accounts |
| Sync this workspace | **Settings → Version history (git)** | Local only, Tracked locally or the sync state |

Opening the list changes nothing. A page opened from it has a **Back to setup** link that returns to the same row. **Skip setup** hides the list for good, and so does Home finding a workflow in the workspace. Reopen it at any time from **Settings → Getting started**.

### After an update

Home shows one row, **APIWeave x.y.z installed**, with **What's new** and a close button. It goes once you close it or open What's new, and the rest of Home stays as it was.

**What's new** is also at **Settings → Updates → What's new**, and is readable offline: security notices first, then new settings, then every change since your previous version. The first update to the version that adds this page shows only that version's changes, because the previous version is unknown; **All releases** lists older ones.

Each new setting offers **Configure now** or **Later**. **Later** changes nothing about the setting: it keeps a reminder under **Saved for later** in **Settings → Updates** until you save that setting or dismiss the reminder.

Closing the last tab, deleting or moving the open workflow, or opening a workflows URL with no tab lands on Home. An open workflow with no step but **Start** and **End** shows a hint. With the two connected and the camera not locked it reads **Add your first step** and points at the plus on the line. Otherwise it reads **Nothing here yet** and points at **Add nodes** and **Import**.

## The command palette

`Ctrl+K`, or the command icon in the canvas toolbar, opens the command palette. It lists commands and, once you type two characters or more, also searches the workspace: up to five workflows and up to ten nodes, after a short pause. A workflow result opens its tab; a node result opens its workflow, selects the node and centres the canvas on it.

| Group | Commands |
| --- | --- |
| **Workflow** | **Save workflow**, **Run workflow**, **Show runs** |
| **Canvas** | **Auto-layout canvas**, **Arrange in rows**, **Arrange as a map**, **Arrange in one line**, **Close all chapters** (on a map), **Open JSON editor**, **Import nodes**, **Undo**, **Redo**, **Group selected nodes**, **Ungroup selected nodes**, **Lock camera** or **Unlock camera**, **Enable snap to grid** or **Disable snap to grid**, **Edit selected node** |
| **Workspace** | **Switch workspace or branch**, **New branch** (in a git-tracked workspace) |
| **Help** | **Open tutorials** |
| **Add node** | **Add GET request node**, **Add POST request node**, **Add PUT request node**, **Add DELETE request node**, **Add PATCH request node**, **Add SSE stream node**, **Add WebSocket node**, **Add gRPC call node**, **Add Browser step node**, **Add Assertion node**, **Add Delay node**, **Add Merge node**, **Add Call workflow node**, **Add End node** |
| **Application** | **About APIWeave**, **Keyboard shortcuts** |

Commands that cannot run right now are hidden rather than greyed out: undo has no row with nothing to undo, and run has none while a run is in flight. A command with a shortcut shows the keys instead of its group. The search matches command titles, groups and keywords, so typing `save` finds **Save workflow** and typing `history` finds **Show runs**.

## Keyboard shortcuts

On macOS every `Ctrl` below is `⌘` instead, except `Ctrl+Tab` and `Ctrl+Shift+Tab`. `?` opens the **Keyboard shortcuts** dialog with the same list in the keys your platform uses.

![The Keyboard shortcuts dialog opened with ?](https://apiweave.app/media/screens/canvas-shortcuts.webp)

| Group | Shortcut | Action |
| --- | --- | --- |
| General | `Ctrl+N` | New workflow |
| General | `Ctrl+S` | Save workflow |
| General | `Ctrl+R` or `F5` | Run workflow |
| General | `Ctrl+K` | Open command palette |
| General | `?` | Show keyboard shortcuts |
| General | `Ctrl+Shift+B` | Switch workspace or branch |
| General | `/` | Find a workflow or API call on Home |
| Tabs | `Ctrl+W` | Close active tab |
| Tabs | `Ctrl+Tab` | Next tab |
| Tabs | `Ctrl+Shift+Tab` | Previous tab |
| Panels | `Ctrl+B` | Collapse or expand the sidebar |
| Panels | `Ctrl+J` | Toggle JSON editor |
| Canvas | `Ctrl+Z` | Undo |
| Canvas | `Ctrl+Shift+Z` or `Ctrl+Y` | Redo |
| Canvas | `Ctrl+C` | Copy selected nodes |
| Canvas | `Ctrl+V` | Paste nodes |
| Canvas | `Ctrl+D` | Duplicate selected nodes |
| Canvas | `Delete` or `Backspace` | Delete selected nodes |
| Canvas | `Ctrl+G` | Group selected nodes |
| Canvas | `Ctrl+Shift+G` | Ungroup selected frame |
| Canvas | `Ctrl+Shift+↑` | Select the node above |
| Canvas | `Ctrl+Shift+↓` | Select the node below |
| Canvas | `Ctrl+Shift+←` | Select the node to the left |
| Canvas | `Ctrl+Shift+→` | Select the node to the right |
| Node editor | `←` or `Alt+←` | Previous node |
| Node editor | `→` or `Alt+→` | Next node (pick a branch at a fork) |

The copy, paste, undo and delete shortcuts are context-aware: inside a text field or editor, the native text behaviour applies instead.

## Settings

**Settings** in the sidebar opens a page in the middle column and replaces the sidebar's list with two groups of rows. The row for the page you are on is lit. Every row navigates; none opens a dialog.

| Group | Row | Subtitle | Documented in |
| --- | --- | --- | --- |
| Workspace | **Projects** | Organize workflows into projects | [Projects](projects.md) |
| Workspace | **Environments** | Manage scoped environments | [Environments and Secrets](environments-and-secrets.md) |
| Workspace | **Secrets** | Manage encrypted secrets | [Environments and Secrets](environments-and-secrets.md) |
| Workspace | **Version history (git)** | Keep this workspace's history in git | [Git Workflows](../guides/git-workflows.md) |
| App | **Getting started** | Optional setup, in any order | [First-launch setup](#first-launch-setup) |
| App | **Agents** | Launch a coding agent in your project folder | [Coding Agents](coding-agents.md) |
| App | **Appearance** | Theme for the whole app | [Appearance and Themes](appearance.md) |
| App | **Background** | Tray and start at login | [Background settings](#background-settings) |
| App | **Browser** | Which browser runs browser steps, and whether it shows | [Browser Steps](browser-steps.md) |
| App | **Canvas** | Auto-save, drag, zoom and snap behaviour | [Canvas settings](#canvas-settings), including the default layout |
| App | **Git accounts** | GitHub and GitLab accounts your workspaces sync as | [Git Workflows](../guides/git-workflows.md#git-accounts) |
| App | **MCP server** | Let agents drive your workflows | [MCP Integration](mcp-integration.md) |
| App | **Network** | Proxy, trusted certificates and client certificates | [Network](network.md) |
| App | **Storage** | How long history is kept, and the space it takes | [Storage settings](#storage-settings) |
| App | **Updates** | Check for and install new versions | [Release and updates](../reference/release-and-updates.md) |
| App | **Web interface** | Use APIWeave in your browser | [Web Interface](web-interface.md) |
| App | **About** | Version, platform and where your data lives | [About](#about) |

The **Updates** row is the one row whose subtitle changes: it names the new version when a release is available, says that version is ready to install once it has downloaded, and carries the same dot as the **Settings** navigation row.

Workspace rows act on the current workspace. App rows are per-machine: they apply to every workspace and survive switching.

## Canvas settings

**Settings › Canvas** is two cards. The theme picker used to live here and now lives on **Settings › Appearance**.

### Saving

| Row | What it does |
| --- | --- |
| **Auto-save** | Saves about 700ms after you stop editing. On by default. **Save** and `Ctrl+S` still flush immediately with it off |

### Canvas

| Row | What it does |
| --- | --- |
| **Default layout** | **Rows** (the default), **Map** or **Line**. Used by the wand, by imports, and by agents that do not choose one. See [Arranging a Workflow](canvas.md#arranging-a-workflow) |
| **Left-drag on empty canvas** | **Pan** (the default) or **Box-select**. Holding Space always pans whichever is chosen, and middle-drag pans either way |
| **Wheel zooms** | On, the scroll wheel zooms. Off, it pans and `Ctrl`+wheel zooms, which is what a trackpad wants |
| **Snap to grid** | Dragged nodes land on the canvas grid. Off by default; shows **Grid size** when on |
| **Grid size** | The grid in canvas pixels, from 8 to 96. `24` matches the dots you can see |
| **Contextual canvas tips** | Shows a shortcut when the current selection unlocks an action. On by default |
| **Show minimap** | The graph overview in the bottom-right corner. Off by default, which keeps the canvas clear |

All of these are per-machine, not per-workspace: switching workspaces leaves them as they are. None of them is stored in the workspace.

## Background settings

**Settings › Background** is one card, **When the window closes**, with two switches.

| Row | What it does |
| --- | --- |
| **Keep running in the tray** | Closing the window hides it to the system tray instead of quitting, so the MCP server and git sync stay reachable. Quit from the tray menu |
| **Open at login** | Starts APIWeave hidden in the tray when you sign in. On Linux it writes `~/.config/autostart/apiweave.desktop`; a bare compositor such as Hyprland or Sway needs `exec-once = apiweave --hidden` in its own config instead |

The tray menu has **Open APIWeave** and **Quit APIWeave**, plus **Open in browser** while the [web interface](web-interface.md) is on. It exists while the window can be hidden — that is, while **Keep running in the tray** is on, or when the app was started hidden. On a Linux desktop with no tray support the icon is simply invisible, and launching APIWeave again brings the window back.

Background operation is what lets an agent keep working after you close the window; see [Coding Agents](coding-agents.md#keep-running-in-the-background).

## Storage settings

**Settings › Storage** is a desktop-app page. Its **Limits** card decides what is kept:

| Row | Choices | Default |
| --- | --- | --- |
| **Runs kept per workflow** | 10 to 500. A data-driven or load run counts as one | 100 |
| **Delete runs older than** | 7, 14, 30 or 90 days, or never | Never |
| **Screenshots of passed steps** | None, the last 5, 10 or 25 runs, or all kept runs. Failed steps keep theirs as long as the run | Last 10 runs |
| **Moving video of browser steps** | On or off. Kept for each workflow's last run and last passing run | On |
| **Delete backups after** | 7, 14 or 30 days, or never | 14 days |
| **Delete logs after** | 3, 7, 14 or 30 days | 14 days |

A run is deleted when it passes either run limit. Before a change that deletes something is saved, the page says what it would delete now and asks you to confirm.

**Space used** shows the size of run history, screenshots, videos, backups and logs, with a button to delete each. Runs in progress and today's log are never deleted. **Compact now** returns unused space in the database to the disk and deletes nothing.

Agents cannot read or change these settings over MCP.

## About

Two routes reach the same self-description: the version button in the sidebar footer, and **Settings › About**. The dialog and the page render the same content, so they cannot disagree.

| Element | What it shows |
| --- | --- |
| Version line | `v1.7.0 · local-first API workflows` |
| Electron, Chromium, Node | The three runtime versions |
| Platform | `Windows (x64) · 10.0.22631` — operating system, architecture and kernel release |
| Licence | `MIT` |
| Data folder | The full path, with **Reveal** (opens it in the file manager) and **Copy** (copies the path; the label flips to **Copied**) |
| **Copy diagnostics** | Puts a plain-text block with the version, runtime versions, platform and data folder on the clipboard. It carries nothing that could hold a credential |
| Links | **GitHub repository** and **Documentation**, both opening in the browser |
| Acknowledgements | The frameworks the app is built on |

![About APIWeave showing the version, platform and the Data folder actions](https://apiweave.app/media/screens/app-about.webp)

The **Data folder** is where the local SQLite database and the secrets keyfile live. Logs sit in the app's own log folder, which **Settings › Updates → Show update log** opens in your file manager. A startup failure names both paths.

## Troubleshooting

- **If the sidebar will not expand**, the window is narrower than 1024px, where it is always the rail. Widen the window, or click a section row to open the sidebar as an overlay.
- **If `Ctrl+B` does not toggle the sidebar**, focus is inside a text field, filter or editor that owns the key. Click the canvas background and try again.
- **If a tab shows a dot that will not clear**, its last save failed; the status bar reads **Save failed**. Save again with `Ctrl+S`, and if a notice says the workflow changed elsewhere, choose **Load latest** or **Overwrite**.
- **If the version button shows an update dot you did not expect**, **Settings › Updates** names the release and the policy that found it.
- **If a shortcut listed above does nothing**, press `?` for the same table with your platform's keys, and check that focus is not inside a text field.

## Related

- [The Canvas](canvas.md): the canvas, node types, run controls and the full toolbar.
- [Workspaces](workspaces.md): the workspace switcher and moving work between workspaces.
- [Appearance and Themes](appearance.md): the eight themes and where the choice is stored.
- [In-App Tutorials](tutorials.md): the lesson library behind the sidebar footer's Tutorials button.
