# The Canvas

*How to build, edit, and run a workflow on the APIWeave canvas: the toolbar, the Add nodes panel, connections, the node menu and editor, the JSON editor, version history, and saving.*

## Prerequisites

- [Concepts](../getting-started/concepts.md) for the basic vocabulary (workflow, node, edge, run, variable, extractor, environment).
- [Installation](../getting-started/installation.md) so the app is running.
- [Your First Workflow](../getting-started/first-workflow.md) if you have never placed a node.

## Table of Contents

- [Workflows and Tabs](#workflows-and-tabs)
- [Building a Workflow](#building-a-workflow)
- [The Toolbar](#the-toolbar)
- [Arranging a Workflow](#arranging-a-workflow)
- [The Add Nodes Panel](#the-add-nodes-panel)
- [The Quick-Add Menu](#the-quick-add-menu)
- [Connecting Nodes](#connecting-nodes)
- [Selecting, Copying and Undoing](#selecting-copying-and-undoing)
  - [Copy, paste and duplicate](#copy-paste-and-duplicate)
  - [Undo and redo](#undo-and-redo)
  - [Frames and notes](#frames-and-notes)
- [The Node Menu](#the-node-menu)
- [The Node Editor](#the-node-editor)
  - [Stepping between nodes in the editor](#stepping-between-nodes-in-the-editor)
  - [Saving and unsaved changes](#saving-and-unsaved-changes)
  - [Failure handling](#failure-handling)
- [The JSON Editor](#the-json-editor)
- [Version History](#version-history)
- [The Minimap and Canvas Settings](#the-minimap-and-canvas-settings)
- [Search and Shortcuts](#search-and-shortcuts)
- [Recommended Build Pattern](#recommended-build-pattern)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## Workflows and Tabs

Each workflow opens in its own tab on one canvas in the middle column. Switching tabs keeps every open workflow where you left it. A workflow can live inside a project, or outside any project; see [Projects](projects.md) for grouping and export. The sidebar, tab strip and Home are described in the [Tour of the App](app-tour.md).

With `checkout` and `login` open, the tab strip shows both, `Ctrl+Tab` moves between them, and `Ctrl+W` closes the active one.

## Building a Workflow

1. Create a workflow with **New workflow** in the sidebar or on Home. A **Start** node and an **End** node are placed and connected, so every new workflow is already a complete Start → End graph.
2. Point at a line and click its plus, **Add a step here**. Choose a step and it is put on that line: connected to both ends, given room, and opened in its editor. In a new workflow the plus is always shown, and a click on a row of **Add nodes** or a step from the command palette goes on the same line.
3. You can also drag a node from the **Add nodes** panel (the plus button at the bottom-right of the canvas) and connect it yourself: drag from the output handle on a node's right edge to the input handle on the next node's left edge. A connection that leads back to an earlier node is refused: workflows have no loops. If you connect a new workflow's steps by hand, delete its direct Start → End edge, or a run can reach End without passing through them.
4. Select a step and choose **Edit** above it, or press `Enter`, to open its editor. Double-clicking the step does the same. The expanded node body also offers quick edits for its method, URL and key/value fields.
5. Pick the environment for the run from the toolbar. **No environment** runs with no `{{env.*}}` values.
6. Click **Run** to execute the full graph. The run's outcome appears on the nodes, in the status bar, and in the **Runs** tab.
7. Changes save themselves about 700 ms after the last edit; **Save** or `Ctrl+S` writes at once.

A simple login flow looks like this on the canvas:

```text
[ Start ] -> [ HTTP request: POST /login ] -> [ Assertion ] -> [ End ]
                                                          |
                                                          +-> [ HTTP request: cleanup ] (fail path)
```

## The Toolbar

The floating toolbar at the top of the canvas holds the actions that operate on the whole workflow. It never wraps: as the canvas narrows, controls move into the **More actions** (⋯) menu. Every control is named here as its label or tooltip reads.

A run against staging is two controls: pick **Staging** in the environment picker, then click **Run**. **Save** and the version-history button sit on the same bar for the edits before and after it.

| Control | What it does |
| --- | --- |
| **Save** | Flushes the workflow to disk immediately, bypassing the 700 ms auto-save debounce (`Ctrl+S`). |
| **Undo** / **Redo** | Reverses or repeats a canvas edit. Icon-only; the tooltip shows the shortcut. |
| **Frame selection** | Wraps the selected nodes in a new frame (`Ctrl+G`). Disabled until two ungrouped nodes are selected. |
| **Ungroup selection** | Releases a selected frame or a framed node (`Ctrl+Shift+G`). |
| **Command palette** | Opens the command palette (`Ctrl+K`). Covered in the [Tour of the App](app-tour.md#the-command-palette). |
| **Runs** | Opens the right panel on the workflow's **Runs** tab. See [Runs and Run History](runs.md). |
| **Version history** | Opens the local version history. The icon is a clock with an arrow. See [Version History](#version-history). |
| **JSON** | Opens the workflow JSON editor (`Ctrl+J`). See [The JSON Editor](#the-json-editor). |
| **Import** | Opens **Import to add nodes** for the current workflow. See [Import OpenAPI, HAR, cURL and WSDL](import.md#import-to-add-nodes). |
| **More actions** (⋯) | Holds whichever controls did not fit. **Move to project…** and **Browser for this workflow…** are always here. At the widest density they are the menu's only rows. **Browser for this workflow…** sets the [language and time zone](browser-steps.md#language-and-time-zone) browser steps use. |
| Environment picker | Chooses the environment for this workflow. Its first option is **No environment**. |
| **Refresh from OpenAPI spec** | Re-fetches the OpenAPI document pinned on the selected environment. It appears only when that environment has a **Swagger doc URL**. See [Refresh from OpenAPI Spec](import.md#refresh-from-openapi-spec). |
| **Record** | Records browser steps by clicking through a page. See [Browser Steps](browser-steps.md). |
| **Run with data** | Opens a CSV or JSON file and runs the workflow once per row. Icon-only. See [Data-Driven Runs](data-driven-runs.md). |
| **Run** / **Cancel** | Runs the full workflow from Start, or cancels the run in flight. See [Runs and Run History](runs.md#run-and-cancel). |
| **Run options** (chevron) | Opens **Load run…**, **Rerun failed branches**, and **Run from <node>** for a failed run. |

![The canvas toolbar and the More actions (⋯) menu that holds the controls that do not fit](https://apiweave.app/media/screens/canvas-toolbar.webp)

Two more controls sit at the right end of the bar:

- The camera lock (**Lock camera** / **Unlock camera**) freezes the viewport during a run. A manual zoom or pan also pauses following; a **Resume follow** pill hands control back to the run camera. During a run the view stays still when the whole workflow fits with readable names, and follows a larger one. See [Camera-follow during runs](visualization-and-debugging.md#4-camera-follow-during-runs).
- The agent launch button reads **Set folder** until the workflow or project has a folder, then shows the preferred agent's name with **Agent options** beside it. See [Coding Agents](coding-agents.md).

A control that has folded into **More actions** is still the same action: **Undo**, **Redo**, **Frame selection**, **Ungroup selection**, **Command palette**, **Runs**, **JSON editor**, **Import nodes**, **Move to project…** and **Browser for this workflow…** are the menu's rows at the narrowest widths. Label-only names in the table above (such as **JSON**) are tooltips on the icon when labels are hidden.

## Arranging a Workflow

The wand in the controls at the bottom-left of the canvas arranges your workflow for you. Click it to use your default layout.

There are three layouts:

- **Rows** reads like a page. The flow runs left to right and wraps onto the next row. This is the default.
- **Map** folds a large workflow into chapters you can open. See [Map](#map).
- **Line** is one long line, left to right.

To pick a layout, point at the wand. A menu opens beside it. You can also right-click the wand, press and hold it, or focus it and press the right arrow. The menu marks your default and the layout this workflow uses now.

The menu stays open after you choose, so you can try one layout and then another. Each try is one step of [undo](#undo-and-redo), so `Ctrl+Z` takes you back. In the menu, the up and down arrows move, `Enter` applies, and `Escape` closes it.

![Opening the layout menu on a workflow in one long line and choosing Rows, which wraps it to fit the window](https://apiweave.app/media/docs/canvas-layouts.webp)

The command palette has **Auto-layout canvas** (your default), **Arrange in rows**, **Arrange as a map** and **Arrange in one line**.

To change the default, choose **Change default…** in the menu, or open **Settings › Canvas › Default layout**. Imports that build a new workflow from requests use it too; an imported APIWeave file keeps its own layout. So do agents, when they create a workflow and do not choose a layout. A workflow keeps its own layout after it is arranged.

When you zoom out, each step shows only its name, in larger text, with its status colour. Further out only the colour is left. A step you select keeps its details. An arranged workflow that fits on screen with readable names opens showing all of it.

### Map

**Map** groups related steps into chapters, such as **Auth**, **Cart** and **Payments**. Each chapter is shown as one card. The card has the chapter's name, the number of steps, the requests it makes, and a row of marks along the bottom: one for each step in the order they run, tall for a request and short for a check. During a run each mark takes the colour of its step, so you can see where a chapter is and where it failed. A workflow with only one subject gets no chapters and looks like **Rows**.

A chapter is a [frame](nodes/note-and-frame.md). APIWeave finds them when you choose **Map**, and finds them again each time you choose it. Frames you drew are kept.

![A checkout arranged as a map: a passed Cart card, the Payment chapter open to show its three steps, and a failed Order confirmation card](https://apiweave.app/media/screens/canvas-map.webp)

- To open a chapter, click its arrow, double-click the card, or select it and press `Enter`. Do the same on its title bar arrow to close it.
- Several chapters can be open. **Close all chapters** is in the right-click menu and the command palette.
- In an open chapter you move, edit and connect steps as usual. To connect steps in two chapters, open both.
- Cards cannot be dragged, and `Delete` does not remove them. To remove a chapter and keep its steps, select it and choose **Ungroup**.
- A new step dropped on an open chapter joins it. Anywhere else it stays on its own.

Rename a chapter, or change its colour, and it becomes yours. APIWeave then keeps it in every layout.

Switching from **Map** to another layout removes the chapters APIWeave made, so it asks first. Your steps stay. Choose **Keep the map** to change nothing. `Ctrl+Z` brings the chapters back.

During a run, each card shows how many of its steps are done. A card turns red when a step fails and names that step. Click the name to open the chapter at it. No chapter opens or closes by itself.

## The Add Nodes Panel

The plus button at the bottom-right of the canvas opens the **Add nodes** panel. Its title reads **Add nodes — click or drag**, and the **Filter nodes…** box narrows the list as you type.

- Click a row to add that node in the middle of the view. In a new workflow it goes on the line between **Start** and **End**, as with [the plus on a line](#connecting-nodes).
- Drag a row onto the canvas to place it under the pointer.
- A new step is never put on top of another: it moves down until it is free.
- The panel closes after a click, and after a drag starts.

Dragging **POST request** onto the canvas creates an HTTP request node already set to `POST`; clicking it adds the same node without the placement gesture.

Nodes are grouped the way the palette groups them:

| Section | Rows |
| --- | --- |
| **HTTP requests** | **GET request**, **POST request**, **PUT request**, **DELETE request**, **PATCH request** |
| **Streaming** | **SSE stream**, **WebSocket** |
| **gRPC** | **gRPC call** |
| **Browser** | **Open a page**, **Click**, **Type into a field**, **Check text**, **Save a value** |
| **Control flow** | **Delay**, **Merge**, **Call workflow**, **End** |
| **Validation** | **Assertion** |
| **Annotations** | **Note** |
| **Layout** | **Frame** |

Two more sections appear when they have content:

- **Saved presets** lists the node configurations saved in this workspace. Dragging one into any workflow in the workspace recreates the node with its configuration. See [Node Presets](node-presets.md).
- An imported group appears for each import added to the canvas with **Import to add nodes** (OpenAPI, HAR, cURL or WSDL), named after the document. See [Import to Add Nodes](import.md#import-to-add-nodes).

The **Show panel** button beside the plus button opens the right panel's **Variables**, **Functions** and **Runs** tabs; the [Tour of the App](app-tour.md#the-right-panel) maps them.

## The Quick-Add Menu

Right-click an empty part of the canvas to open the quick-add menu where the pointer is. It lists the same catalogue as the Add nodes panel, with one search field reading **Add node…**.

Right-click and type `assert`. The matches are ranked by how well the node's own name matches: an exact name first, then a name that starts with what you typed, then a word inside the name, then the middle of a word, and last a row that only matched through its method or description. So **Assertion** is the first row and the highlighted one, and `Enter` adds it at the pointer. A description-only match, such as **SSE stream** for "assert", stays in the list below it.

![Right-clicking empty canvas, typing "assert", pressing the down arrow to highlight Assertion and Enter to add it from the quick-add menu](https://apiweave.app/media/docs/canvas-quick-add.webp)

- Type to filter. Arrow keys move through the rows, `Enter` adds the highlighted node at the pointer, and `Escape` closes the menu.
- The menu uses the same section headings in a single dense list, with no panel chrome.
- The plus on a line opens the same menu with only the steps that can stand on a line: not **End**, **Note** or **Frame**. Its search field reads **Search steps…**. It opens below the plus when it fits there, and otherwise on the side with more room.
- Double-clicking empty canvas does not open this menu: it fits the whole graph in view. Double-clicking a step opens its editor. A frame renames in place, and a note's title and body are edited in place.
- A connection drag that ends on empty canvas adds nothing. Connections run only between handles.

## Connecting Nodes

Drag from a node's output handle to another node's input handle. The handle under the pointer highlights when the connection is allowed.

- Assertion nodes have **Pass** and **Fail** outputs.
- SSE stream, WebSocket and a server-streaming gRPC call have **ready** and **complete** outputs. **ready** fires after the handshake or when the call is accepted; **complete** waits for the final bounded result.
- A connection that would close a loop is refused while dragging. If it is dropped anyway, a notice says **That connection would create a loop**, because a workflow runs each node once.
- Click an edge to select it, then press `Delete` or `Backspace` to remove it.

### Adding a step on a line

Point at a line, select it or `Tab` to it to show its two buttons: the plus, **Add a step here**, in the middle, and the trash can, **Delete edge**, to its right. The new step takes the line's place with two connections:

- The first leaves the same output as before, so a step added on a **Fail** line runs only on failure.
- The second leaves the new step's usual output: **Pass** for an Assertion, **complete** for a stream.
- When there is not room enough, the steps after it move to the right. A frame around both ends grows to hold it.
- One `Ctrl+Z` takes all of it back.

A locked camera has no plus, as it has no right-click menu, and stays where it is when a step is added. In a [Map](#map), a line that stands for several connections has no buttons.

## Selecting, Copying and Undoing

Click a node to select it. To select more, hold `Shift`, `Ctrl` or `⌘` while clicking each one. The toolbar's **Frame selection** acts on the selection; a frame is a canvas object that holds nodes without executing them.

Select the login request, `Shift`-click the logout request, then press `Ctrl+G` to frame both.

### Copy, paste and duplicate

- **Copy** (`Ctrl+C`) copies the selected nodes and the edges between them. Copying a frame copies what it holds.
- **Paste** (`Ctrl+V`) pastes the copy offset from the originals, selected.
- **Duplicate** (`Ctrl+D`) does the same in one step.
- The clipboard lives for the session only and does not survive a restart.
- The shortcuts are canvas-only. When focus is inside a text field or editor, normal text copy and paste take precedence; click the canvas first if a paste lands on the original node.

### Undo and redo

Undo (`Ctrl+Z`) and redo (`Ctrl+Shift+Z` or `Ctrl+Y`) cover the edits made on the canvas since it was opened. They do not cross a reload; use [Version History](#version-history) for earlier states. Focus inside a text field uses that field's own undo.

### Frames and notes

A **Frame** groups related nodes and moves as a unit; a **Note** holds context without running. Both are canvas objects rather than steps, so they have no run result and no editor dialog: click a note's title or body to edit it in place, and double-click a frame's name to rename it. Frame colour swatches appear when a frame is selected. See [Notes and Frames](nodes/note-and-frame.md).

![Adding a note, then framing it with two nodes using Frame selection](https://apiweave.app/media/docs/canvas-frame-note.webp)

## The Node Menu

Right-click a node, or click its **⋯** button, to open the same **Node actions** menu. Rows are grouped:

- **Run from here** on any step that can run, plus the browser-step actions when the node is a browser step: **Re-pick element**, **Re-record from here**, **Record after this step**, **Turn into extract** and **Make value a variable**. See [Browser Steps](browser-steps.md).
- **Duplicate**, **Copy** and **Save as preset**. **Save as preset** stores the node's configuration in the workspace; see [Node Presets](node-presets.md).
- **Expand** or **Collapse** changes the node body on the canvas.
- **Delete** removes the node and its edges.

On a working login request, **Save as preset** puts its configuration in the Saved presets section for every workflow in the workspace.

**Start** and **End** have no menu and no editor: they carry no settings and execute nothing. They are the entry and terminal marks of a path. Notes and frames have no menu either; they are edited in place.

Run from here reuses the earlier nodes' results and variables from the last run instead of sending them again. See [Rerun from a node, or rerun failed branches](visualization-and-debugging.md#6-rerun-from-a-node-or-rerun-failed-branches).

## The Node Editor

Select a step and choose **Edit** above it or in its node menu, press `Enter`, or double-click the step, to open its editor. Closing it returns to the step. The title bar holds **Previous** at the left edge, the node's name, its kind badge, **Next**, and the close button. Some node bodies also link to the full editor with an action such as **Change strategy** or **Choose target workflow**.

The editor has a tab strip for the node's own settings and a **Response** pane beside them. The pane's **Hide response** button collapses it; the split and the pane's state survive stepping to another node.

| Node kind | Tabs |
| --- | --- |
| HTTP request | **Params**, **Auth**, **Headers**, **Body**, **Cookies**, **Scripts**, **Settings** |
| SSE stream | **Endpoint**, **Headers**, **Finish**, **Settings** |
| WebSocket | **Endpoint**, **Headers**, **Messages**, **Finish**, **Settings** |
| gRPC call | **Endpoint**, **Message**, **Metadata**, **Finish**, **Settings** |
| Browser step | **Step**, **Settings** |
| Assertion | **Rules**, **Settings** |
| Delay | **Duration**, **Settings** |
| Merge | **Strategy**, **Conditions**, **Settings** |
| Call workflow | One form: target, **For each**, **Input mapping**, **Output mapping** |

Each kind keeps the tab you last chose for it while you step through a workflow. The per-kind fields are documented in [the node reference](nodes/README.md). The footer's **Cancel** discards the edits made since the editor opened; **Save** applies them. Closing the editor, pressing `Escape`, clicking outside it, and **Previous** or **Next** also apply them. `Ctrl+S` inside the editor, including in a text field, applies the edits and saves the workflow, leaving the editor open.

### Stepping between nodes in the editor

The title bar's **Previous** and **Next** walk a workflow without closing one node to open the next. Hover a button to see where it goes: the node's name and what it does, such as `Next: Click · click getByRole('button', { name: 'Save' })` or `Next: Get user · GET /users/{{variables.id}}`.

![Stepping Previous and Next through the node editor, then choosing a branch at an Assertion](https://apiweave.app/media/docs/node-editor-step-branch.webp)

- **Next** follows the node's outgoing edges. When there are several (an Assertion's **Pass** and **Fail**, a fan-out), the button shows a branch icon and a count, and pressing it opens a numbered picker. Pass and ready branches are listed first, fail branches last, and the branch the last run took is highlighted, so pressing **Next** again takes it. Following a run through the editor is `→ → → …`.
- **Previous** goes back the way you came. With nothing to go back through (you opened the editor on this node), it follows the incoming edges, and a Merge offers each of its inputs.
- Start, End, frames and notes are never stepped to.
- In the picker, `↑`/`↓` move, `1`–`9` pick a row, `Enter` takes the highlighted one, and `Escape` closes the picker without closing the editor.

When you close the editor, the canvas selects and centres the node you ended on. **Edit selected node** in the command palette (`Ctrl+K`) opens the editor on the selected node.

### Saving and unsaved changes

A pending auto-save is never dropped: switching or closing a tab, and quitting the app, send it immediately. If the workflow still has unsaved changes after that, because auto-save is turned off in **Settings › Canvas** or the save failed, switching to another tab keeps them as a draft on the tab, marked with the unsaved dot. They are back on the canvas when you return.

Closing a tab with unsaved changes, and quitting, ask whether to **Save**, **Discard** or **Cancel**, once per such tab. **Cancel** stops the close or the quit. A tab closed because its workflow was deleted closes without asking: there is nothing left to save to.

Every save is checked against the revision the canvas loaded. If the workflow changed elsewhere in the meantime, an agent over MCP or another window, the save is refused instead of overwriting that change. Your edits stay on the canvas unsaved, and a notice offers **Load latest** to discard your edits and show the newer version, or **Overwrite** to save yours over it.

The status bar at the bottom of the canvas reports **Saved**, **Unsaved changes**, **Saving…** or **Save failed** beside the run state. See [The status bar](app-tour.md#the-status-bar).

### Failure handling

A failed node stops the run along its path; other parallel branches still finish, and the run is marked failed. Turn on a node's **Continue on failure** in its **Settings** tab to let the run carry on past that node; the run is still marked failed.

To rerun only part of a workflow after fixing a step, use **Run from here** on a step or **Rerun failed branches** from the **Run options** menu beside **Run**, or from a failed run in the **Runs** tab. The steps upstream are not sent again: their results and variables from the earlier run are reused. See [Runs and Run History](runs.md#rerun-part-of-a-workflow).

## The JSON Editor

**JSON** on the toolbar, or `Ctrl+J`, opens the workflow's `nodes`, `edges` and `variables` in a raw JSON editor. The **Keyboard shortcuts** dialog lists the shortcut as **Toggle JSON editor** under **Panels**. **Apply** (`Ctrl+S`) validates, applies and saves them. Closing with unapplied changes, by `Escape`, a click outside or the close button, asks **Apply**, **Discard** or **Keep editing**. Invalid JSON stays open with the error shown.

The editor is the precise path for a change the canvas cannot express, such as editing a response schema or a condition that a picker builds. The canvas reloads from the applied document, so the graph on screen is the graph that was saved.

The editor's **AI prompt** view copies instructions for an AI tool. In a workflow that goes with them, credentials read `<REDACTED>`:

- Values under a credential's name, such as `password`, `token`, `apiKey`, `pin` or `Authorization`: in headers, auth settings, query and form rows, variables, assertions and bodies (JSON, form, multipart, XML, YAML, plain `name: value` lines and GraphQL text), and typed by a browser step into such a field.
- The login and the credential parameters of an address, every cookie value, the content of an uploaded file stored in the node, and keys and tokens recognised by their shape, such as a JWT or a PEM private key.
- In a script or a `.proto` file, only a quoted value right after such a name.

A `{{...}}` reference stays readable when it stands alone or beside a word such as `Bearer`.

It recognises names and a few shapes, not every credential. A value under another name, in a list of JSON-RPC params, in a binary WebSocket message, in the path of an address or passed to a script function stays, so read the prompt before you paste it. **Apply** refuses text that still holds `<REDACTED>` and names the places: put the value back there, best as a `{{secrets.NAME}}` reference.

## Version History

Undo covers the edits on the canvas since it opened. **Version history**, the clock-with-arrow button on the toolbar, goes further back and covers changes that did not come from the canvas: a bad auto-save, an agent's edit over MCP, an import into the workflow, or a response-time check added on Home.

![The Version history dialog showing a version's Restore preview with its node changes](https://apiweave.app/media/screens/canvas-version-history.webp)

Each version is the workflow as it was just **before** a change replaced it, labelled with that change: *Before canvas edits*, *Before Home*, *Before agent Claude Code*, *Before import*, *Before restore*. A version is kept:

- while you edit on the canvas, at most once every 10 minutes, because auto-save runs every 700 ms and a version per save would bury the useful ones;
- always before an agent, an import, a restore or a Home check changes the workflow, and before the first canvas save after one of those;
- never twice in a row with the same content, and never for a save that changes nothing: an unchanged save creates no version, moves no revision and notifies no other reader, so an agent's next edit is not refused as stale.

Each workflow keeps its newest 50 versions, none older than 90 days. Versions are deleted with their workflow.

A version's preview says what restoring it would change: how many nodes it adds back, removes and changes. Restoring writes the version's name, description, nodes, edges, variables, tags and node templates back over the workflow; its project and selected environment stay as they are. Your unsaved edits are saved first, and the workflow as it was before the restore is kept as a version itself, so a restore can be undone the same way. A restore is checked against the revision the canvas is on, like any save: if the workflow changed elsewhere in the meantime it is refused and nothing is overwritten.

Versions stay on this computer: they are never exported. They hold the same configuration as the workflow itself, `{{secrets.NAME}}` references rather than secret values. An agent can list a workflow's versions (`workflows_listRevisions`, metadata only); reading one and restoring one are yours, in this dialog. This local history is not git history; see [Keep Tests in a Git Repository](../guides/git-workflows.md).

Pick *Before import*, read how many nodes it adds back, then choose **Restore** to return to that shape.

The in-app **Restore an earlier version of a workflow** lesson walks through a restore; open the tutorial library from the sidebar or with **Open tutorials**, described in [In-App Tutorials](tutorials.md).

## The Minimap and Canvas Settings

The minimap in the bottom-right corner is the graph overview. It is off by default and is turned on with **Show minimap** in **Settings › Canvas**. While the run camera moves, the minimap freezes and resumes when the camera comes to rest.

Turn it on, then drag inside it to pan the canvas and use the wheel over it to zoom.

**Settings › Canvas** also holds **Auto-save**, **Default layout** (see [Arranging a Workflow](#arranging-a-workflow)), **Left-drag on empty canvas** (**Pan** or **Box-select**), **Wheel zooms**, **Snap to grid** with **Grid size**, and **Contextual canvas tips**. These are per-machine settings. The full table is in [Canvas settings](app-tour.md#canvas-settings).

## Search and Shortcuts

`Ctrl+K` opens the command palette, which also searches this workspace's workflows and nodes once you type two characters. The command list, the search behaviour and the full keyboard shortcut table live in the [Tour of the App](app-tour.md#the-command-palette) and [Keyboard shortcuts](app-tour.md#keyboard-shortcuts). Press `?` on the canvas for the same list in the keys your platform uses.

![Opening the command palette with Ctrl+K, searching for a node and jumping to it on the canvas](https://apiweave.app/media/docs/canvas-palette-jump.webp)

Search matches names, labels, node types, methods, URL paths and extractor names. It never inspects request bodies, headers, auth, query strings or variable values, so it cannot match a secret.

Two canvas-specific notes:

- `Ctrl+Tab` and `Ctrl+Shift+Tab` stay on Control on macOS, because `⌘Tab` switches apps.
- In the node editor, the bare arrow keys step to the previous or next node while focus is not in a text field; `Alt+←` and `Alt+→` work from anywhere, including inside one.

## Recommended Build Pattern

1. Start with the happy path: Start, HTTP request, End.
2. Add an Assertion after each critical call to lock in the contract.
3. Add a fail branch from each Assertion to a recovery or logging call, if you have one.
4. Add Delay and Merge nodes only when the flow actually needs them.
5. Pick the right environment from the toolbar.
6. Run and inspect node-level results before adding more complexity.

## Troubleshooting

- **If a node never runs**, the canvas has no edge from an upstream node into its input handle. Drag a connection from the previous node's output handle to this node's input handle.
- **If a run fails with "Workflow contains a cycle: A → B → A"**, the graph loops back on itself, usually from an edit in the JSON editor or by an agent. Remove one of the edges it names.
- **If a run stops before anything is sent with the Missing environment variables and secrets dialog**, a `{{secrets.X}}` key has no value in the selected environment or the workspace, or an `{{env.X}}` key is not defined there. Click **Add secret** or **Set value** to save the secret, or use **Edit “<name>”** to add the environment variable, and run again. See [Before a run: missing variables and secrets](environments-and-secrets.md#before-a-run-missing-variables-and-secrets).
- **If paste drops a node on top of the source**, copy and paste are canvas-only; click on the canvas first so the focus is not in a text field.
- **If a toolbar control is missing**, the bar has folded it into **More actions** (⋯). At the widest density that menu holds only **Move to project…** and **Browser for this workflow…**.
- **If a recent canvas edit is not in Version history**, versions are taken at most once every 10 minutes while you edit, and a save that changes nothing creates none. Use undo for the last edits.
- **If the canvas pans when you meant to box-select**, change **Left-drag on empty canvas** in **Settings › Canvas**. Holding `Space` always pans, whichever mode is chosen.
- **If Next in the node editor offers a branch you did not expect**, the previous run's branch is highlighted. Open the numbered picker and choose the row you want.

## Related

- [Concepts](../getting-started/concepts.md)
- [Your First Workflow](../getting-started/first-workflow.md)
- [Node Reference](nodes/README.md)
- [Notes and Frames](nodes/note-and-frame.md)
- [Node Presets](node-presets.md)
- [Runs and Run History](runs.md)
- [Tour of the App](app-tour.md)
- [Projects](projects.md)
