# Auto-layout: Rows, Map, and a run you can watch

Status: plan, 2026-12-23. No app code written yet. Design approved from the
prototype in `docs/.scratch/auto-layout/auto-layout-lab.html` (local, not committed).

**Goal.** A 100-step workflow is readable on one screen, and watching it run does
not mean chasing a moving picture. The user picks how workflows are arranged, and
agents arrange everything they build.

## 1. What gets built

| Piece | In one line |
|---|---|
| **Rows** | The flow reads left to right and wraps into rows, like text on a page. The default. |
| **Map** | Chapters of related steps, each folded into one card. Open a card to see its steps. |
| **Line** | Today's layout: one long line. Kept as an option. |
| **Wand** | Click: arrange with the default from Settings. Hover: a side menu with all three. |
| **Setting** | Settings › Canvas › Default layout. |
| **Far names** | Step names grow on the canvas as you zoom out, so they stay readable. |
| **Still camera** | A run does not move the view while the whole workflow is readable. |
| **MCP** | Agents arrange once, after their last edit. They choose the layout and name the chapters. |

## 2. Findings

**F1. The wand only ever makes one line.** `handleAutoLayout`
(`WorkflowCanvas.tsx:1935`) calls `autoLayoutRootNodes`, which runs dagre `LR`.
94 steps fit the window at 5% zoom, where a name is under 1px tall.

**F2. The run camera must travel, because it never goes below zoom 0.7**
(`MIN_READABLE_ZOOM`, `COMFORT_ZOOM` in `runCamera.ts`). On one long line that is
about 14 screens of travel per run.

Measured in the prototype, 94 steps, 1600×1000 window. The travel comes from a
simplified camera model, so treat it as a comparison only.

| Layout | Zoom to fit | Name on screen | Camera travel per run |
|---|---|---|---|
| Line (today) | 5.3% | 0.7px | 14.4 screens |
| Rows | 30.9% | 9.9px | none |
| Map | 100% | 13px | none |

At 186 steps, Rows drops to 21.6% and 6.9px and the camera moves again (6.3
screens). Map stays at 87.8% and does not move. This is why both exist.

**F3. Agents and the canvas use two different layouts.** `layoutWorkflowNodes`
(core) ignores `parentId`: it lays framed steps out as if they were loose, then
stores the result, which the canvas reads as positions inside the frame. The
canvas version handles frames. One shared layout fixes this.

**F4. Agents can already skip layout.** `workflows_create` and `workflows_patch`
lay out on topology changes unless the agent sends `layout: false`.

**F5. Nothing records which layout a workflow uses.** Positions are all that is
saved, so nobody can tell that a workflow is meant to be a Map.

**F6. The layout setting cannot stay in the renderer.** Canvas preferences live in
`localStorage`, which the main process, and so MCP, cannot read.

**F7. Existing parts we reuse.** Frames (`type: "group"`) already have a name, a
colour, members and saved size, and the runner ignores them. `handleMove` already
writes one CSS variable per zoom step without re-rendering. `@floating-ui/react`
is already a dependency.

## 3. Decisions

| # | Decision |
|---|---|
| D1 | **Three layouts: Rows, Map, Line.** Snake and Columns are dropped: half of Snake reads backwards, and Columns needs top and bottom connectors. (User) |
| D2 | **Rows is the default** until the user changes it. |
| D3 | **Wand click applies the default from Settings**, whatever layout the workflow has now. (User) |
| D4 | **Hovering the wand opens a menu on its right.** The controls sit bottom-left, so right is the free side. (User asked for a side menu) |
| D5 | **Choosing a layout in the menu applies it at once and the menu stays open**, so the user can click through all three and compare. Hovering an item does not move the canvas: 100 steps jumping as the pointer passes would be worse than a click. Each try is one Undo. |
| D6 | **A workflow stores its layout** as `canvasLayout: "rows" \| "map" \| "line" \| null`. `null` means it was never arranged. |
| D7 | **The default lives in `app_settings`**, so the canvas and MCP read the same value. |
| D8 | **Map chapters are ordinary frames.** No second grouping system: renaming, colouring and ungrouping already work. |
| D9 | **Map is a view.** Saved positions are always the unfolded arrangement. Folding, opening and card positions are computed for the screen and never saved, so opening a chapter does not create a version or conflict with an agent. |
| D10 | **Chapters nobody drew are found automatically and marked `auto`.** Switching to Rows or Line removes `auto` frames. Frames drawn or renamed by the user, or named by an agent, stay. **The user is warned first** (2c). (User) |
| D11 | **Layout is mandatory for agents, once, at the end of their edits.** Writes no longer arrange, so a series of edits does not rearrange the canvas each time. `layout: false` is removed. If an agent forgets, APIWeave arranges the workflow two minutes after its last write. (User) |
| D12 | **Agents choose the layout and name chapters**, or leave it out and get the workflow's current layout, then the default. (User) |
| D13 | **Keep dagre and the left/right connectors.** Rows is dagre's line, cut into rows. No new layout library. |

## 4. Phases

Each phase ships on its own and leaves a working product. Order: Rows, names,
camera, Map (as approved), then the MCP controls, which need Map to exist.

---

### Phase 1. Rows, in one shared layout

**1a. The layout module.** New files in `app/shared/layout/`, free of React and Electron:

| File | Holds |
|---|---|
| `layoutGraph.ts` | `layoutGraph(nodes, edges, layout)`: the one entry point |
| `strip.ts` | the dagre line, its ranks, and how many edges cross each rank |
| `wrapRows.ts` | where to cut the line, and the best row width |

`layoutGraph` takes `{ id, type, parentId?, position, width?, height? }` and
returns new positions, plus new sizes for frames. `workflowLayout.ts` (core) and
`autoLayout.ts` (canvas) become thin adapters over it. The frame handling now in
`autoLayout.ts` moves into the shared module, which fixes F3. The `TB` direction
is removed: only the MCP tool offered it.

**1b. The Rows algorithm.** Ported from `src/layouts.js` in the prototype:

1. Run dagre `LR` over the root boxes. A frame counts as one box, and edges to its members point at the frame.
2. Group boxes into ranks by centre x. For each gap between ranks, count the edges crossing it.
3. Choose cuts like a text editor breaks lines. Each row costs `((width − length) / width)² + 0.5 × (crossing edges − 1) + 0.02`. The last row has no length cost. The cheapest total wins.
4. Try 60 widths, from 2,200px to the full length, and keep the one that fits a 16:9 window at the largest zoom.
5. Stack the rows 84px apart, each starting at the left edge.

- **Row width is never below 2,200px**, so a chain of up to 6 steps stays on one line.
- **When the whole workflow cannot be read on one screen, rows are at most 3,630px.** That starts at about 100 branching steps, or 200 in a plain chain. Such a run is followed. Rows that fit the view let the camera move straight down instead of along each row and back.
- **Rank spacing goes from 140 to 90.** At 80 to 140 the probe found no edge passing under a step, for 30 and 94 steps.
- **A framed group wraps inside its own frame** when its line is longer than the row width.
- **Disconnected parts** each take their own rows, largest first.
- **Cost:** about 11 ms for 94 steps and 21 ms for 186.

**1c. Notes.** A note stays where it is unless a step now covers it. Covered notes
move to a line above the workflow. Notes inside a frame keep their place.

**1d. Edges between rows.** Today's curve would cut across every step between two
rows. `CustomEdge.tsx` gets a second path shape:

```
step A ─┐
        │  ← 20px out
┌───────┘  ← along the empty gap between the rows
└─ step B
```

- Used when the target starts left of the source's right edge and an empty horizontal gap lies between them.
- Gaps come from the positions on the canvas, not from saved data, so hand-moved steps work too. New `app/src/utils/rowGaps.ts` computes them once per node change, and edges re-render only when the gaps change.
- If the two rows are not neighbours, the path runs down the left side, 60px outside the workflow.
- Several edges in one gap are spread 10px apart. Corners are rounded at 16px.
- If a vertical part would cross a step, or there is no gap, today's curve is used.
- The base line, run fill, travelling dot and hover area all read the same path, so run animation needs no other change.

**1e. Save the layout on the workflow.** Add `canvasLayout` to:

- `WorkflowSchema`, `WorkflowCreate`, `WorkflowUpdate`, and `settings_json` in `WorkflowRepository` (no SQL migration)
- `create`, `update`, `duplicate` and move-to-workspace in `WorkflowService`, plus the handler's `mutableFields`
- `WorkflowRevisionSchema` and its repository, so restoring a version restores its layout
- `.aweproject` export and import, and `projects.ts`
- the Git workspace format, which becomes version 3. Versions 1 and 2 still open and read as `null`. An older APIWeave then shows its existing "update APIWeave" message instead of a schema error
- canvas state (`CanvasWorkflowState`), tab drafts, autosave, and undo entries. Undo must restore it: otherwise undoing Map leaves Map cards over Rows positions

**1f. The first version of the wand** applies Rows. Phase 2 adds the choice. Agent
writes keep arranging on every graph change, now in Rows, until phase 6 moves that
to the end of the edits.

**1g. Imports.** Imports place steps on a fixed grid of 8 per row today
(`import_parsers.ts:158`, `import_service.ts:720`, `postman_import.ts:466`). They
use `layoutGraph` instead:

- A new workflow is arranged with the default layout.
- Adding to a workflow that has a `canvasLayout` arranges all of it again.
- Adding to one that was never arranged puts the new steps in rows below the existing ones, which do not move.

**Tests**
- `layoutGraph.test.ts`: 94 steps fit 1600×848 at 30% or more; no two boxes overlap; a 6-step chain is one row; framed steps stay inside their frame.
- Extend `autoLayout.test.ts`: no drawn edge passes under a step, for both path shapes.
- Extend `workflow_service` tests: an agent adding a step to a frame gets a position inside it (F3).
- One round trip of `canvasLayout` through the Git format, and one through undo.

---

### Phase 2. The wand menu and the setting

**2a. The setting.**
- `CanvasSettingsService` in `app/core/services/`, built like `BrowserSettingsService`, key `canvas.settings`, value `{ defaultLayout }`. Unreadable data falls back to Rows.
- Handlers `canvasSettings.get` and `canvasSettings.set` in `app/core/ipc/handlers/canvas_settings.ts`. They stay out of `tools.ts`: an agent picks a layout per workflow and never changes the user's default.
- `WorkflowService` receives `defaultLayout: () => CanvasLayout`. The CLI does not pass one and gets Rows.
- The canvas loads the value at start into a small store, and the Settings page updates that store.
- **Settings › Canvas**, first row of the Canvas card: **Default layout**, three segments: Rows, Map, Line. Text: "Used by the wand, by imports, and by agents that do not choose one." Until phase 5 it shows Rows and Line only.

**2b. The menu.** New `app/src/components/molecules/LayoutMenu.tsx`:

```
            ┌──────────────────────────────┐
            │ ▤  Rows        Default    ✓  │
 [ wand ] ▸ │ ▦  Map                       │
            │ ─  Line                      │
            ├──────────────────────────────┤
            │ Change default…              │
            └──────────────────────────────┘
```

- Each item has a small drawing of its shape, its name, and one line of help: Rows "Reads like a page", Map "Chapters you can open", Line "One long line".
- **Default** marks the setting. The check marks this workflow's current layout.
- **Change default…** opens Settings › Canvas.
- Opens after 120ms of hover, closes 250ms after leaving. The pointer can cross the gap to the menu without closing it (`safePolygon`).
- Rendered in a portal, because `.react-flow__controls` clips its content.
- **Keyboard:** Enter on the wand applies the default. Right arrow opens the menu, Up and Down move, Enter applies, Escape closes and returns focus. Roles `menu` and `menuitemradio`.
- **Touch and right-click:** long press or right-click on the wand opens the menu.
- The wand's tooltip becomes "Auto-layout: Rows", and hides while the menu is open.

**2c. Applying a layout.** One function, `applyLayout(layout)`, used by the wand, the menu and the command palette:

1. Pause run-following, as today.
2. Set positions and `canvasLayout` together, as one undo step and one save.
3. Steps glide to their place over 250ms. With reduced motion they jump. The glide is CSS on the canvas root for that moment only, so dragging is not affected.
4. Fit the view.

**Warning when leaving Map.** If switching to Rows or Line would remove automatic
chapters, a `ConfirmDialog` asks first:

> **Remove 6 chapters?**
> Rows does not use the chapters APIWeave made for the map, so they will disappear.
> Your steps stay, and so do the 2 chapters you named.
>
> [Keep the map]  [Switch to Rows]

- It appears for the wand, the menu and the command palette alike.
- It does not appear when there is nothing to lose: every chapter was drawn or named by someone. The second sentence leaves out the named chapters when there are none.
- **Keep the map** changes nothing, and focus returns to the wand or the menu.
- Undo brings the chapters back.
- It ships with phase 5, when Map does.

The view changes even when the camera lock is on, as the wand does today.

**2d. Command palette.** **Auto-layout canvas** stays and uses the default. New:
**Arrange in rows**, **Arrange as a map** (phase 5), **Arrange in one line**.

**Tests**
- One component test: click applies the default; hover opens the menu; choosing Line applies it and keeps the menu open; Escape returns focus.
- Service test: the setting is saved, and unreadable data gives Rows.
- `mcp.test.ts`: `canvasSettings.*` is not exposed.

---

### Phase 3. Names that stay readable

Three levels of detail, set by zoom:

| Zoom | A step shows |
|---|---|
| 0.62 and up | everything, as today |
| 0.2 to 0.62 | icon, name and status only |
| below 0.2 | a coloured block with its status |

- Name size on the canvas is `min(max(13, 11 / zoom), 32)` px. It stays at 11px on screen down to 34% zoom, then shrinks.
- `handleMove` writes `--aw-far-name` beside the variable it already writes, and sets `data-detail="full|name|block"` on the canvas root only when the level changes. Nothing re-renders in React.
- `BaseNode.tsx` gets one extra layer with icon, name and status, laid over the step and shown by CSS. **The step's box never changes size**, so connectors, edges and layout do not move.
- Names wrap to two lines, then cut with an ellipsis. The full name is in the tooltip.
- The layer is `aria-hidden`, because the real title is still there.
- A selected, expanded or edited step keeps full detail at every zoom.
- To avoid flicker, a level changes back only after passing its limit by 0.02.
- Frame names keep their own scaling. Their maximum stays at 4×.

**Opening a workflow.** `OPENING_MIN_ZOOM` is 0.8, so a large workflow opens on its
first steps only. When `canvasLayout` is set and names are at least 8px at fit, it
opens showing the whole workflow. Otherwise it opens as today.

**Tests**
- Unit test for size and level by zoom, including the 0.02 margin.
- Extend `node-canvas-visual.spec.ts`: one screenshot at 30% zoom, light and dark.

---

### Phase 4. A camera that stays still

When a run starts, `useRunCamera` chooses one of two modes, once per run:

| Case | Camera |
|---|---|
| Names are at least 8px with the whole workflow in view | **Still.** If a step is out of view, ease once to the full view. Then no movement until the run ends, and none at the end. |
| Workflow too large for that | **Follow**, but from further back: zoom 0.34 instead of 0.7, where names are still 11px. |

- The choice is a pure function, `planRunFraming(bounds, viewport)`, in `runCamera.ts`.
- In follow mode, `MIN_READABLE_ZOOM` and `COMFORT_ZOOM` become 0.34. The existing physics stay. At that zoom about twice as much fits in each direction, so the camera moves in fewer, larger steps. When the graph is a little wider than that view, follow steps back further, down to 8px names, if its whole width then fits; otherwise rows would take the camera sideways and back on every row.
- **If the user is already zoomed in further than that**, follow keeps their zoom, as today.
- **A failure in still mode** does not move the camera. The failed step already glows red and the run panel links to it.
- The camera lock, "resume following" and reduced motion work as today. Resuming in still mode eases back to the full view.
- Resizing the window or opening a side panel mid-run chooses the mode again.

**Tests**
- `planRunFraming`: 94 steps in Rows gives still; 186 gives follow at 0.34; a locked canvas never moves.
- Replay a full run through `stepCamera` in still mode and check that the view is the same from the first frame after the opening move to the last.
- Measure real travel in the app on 94 and 186 steps before and after, and record it here. The figures in F2 are only a model.

---

### Phase 5. Map

**5a. Finding chapters.** New `app/shared/layout/findChapters.ts`. It looks only at
steps that are not in a frame yet:

1. Cut the dagre line at every rank crossed by a single edge.
2. Give each piece a subject: the most common one among its steps.
   - HTTP, SSE, WebSocket: the first path part that is not `api`, a version such as `v2`, a placeholder or an id. `{{env.BASE_URL}}/v1/orders/42` gives "Orders".
   - gRPC: the service name. Browser: the site name. Call workflow: the called workflow's name.
3. Join neighbours with the same subject, and pieces under 3 steps with the piece before them.
4. Split a piece above 25 steps where the fewest edges cross.
5. Start joins the first chapter, End the last. A check stays with the request it checks.
6. Name it after its subject. A repeat gets a number: "Orders (2)". With no subject, use the name of its first step.

If fewer than two chapters result, no frames are created and Map looks like Rows.

**5b. Creating the frames.** Choosing Map adds a frame for each found chapter, with
`auto: true` in its config (a new optional key in `GroupNodeDataSchema`), and saves
the unfolded arrangement: frames in reading order, with rows inside. Applying Map
again removes the `auto` frames and finds them again, and keeps all others.
Renaming or recolouring a frame removes its `auto` mark.

**5c. Drawing the map.** New `app/src/utils/mapView.ts`, a pure function from the real
nodes and edges, plus the set of open chapters, to what React Flow draws:

- A closed chapter becomes one 300×132 card. Its steps are `hidden`, so React Flow does not draw them at all.
- Cards are placed in rows by the phase 1 algorithm. An open chapter takes its real size, and the others move around it.
- Edges between chapters merge into one line per pair of cards.
- Steps outside any frame appear as normal steps. Loose notes go on a line below the cards.

**The main risk in this plan is a screen position leaking into saved data.** Rules:

- Save, undo, copy, run and search keep using the real nodes. Only the `<ReactFlow>` element receives the drawn ones.
- Every change from React Flow passes through `toRealChanges`. For cards, frames and loose steps in Map, it drops position and size changes. For `replace` changes it takes `data` and restores position, size and visibility from the real node.
- Actions that read positions must start from the real nodes. `GroupNode`'s Ungroup button calls React Flow's `setNodes` today, so it moves to a canvas action.
- Merged edges have their own ids. Changes to them are ignored.

**5d. The card.** `GroupNode.tsx` draws it when folded:

```
┌──────────────────────────────┐
│ ● Orders              12 ▸   │
│ POST /orders, GET /orders/…  │
│ ▓▓▓▓▓▓▓▓░░░░  8 of 12        │
└──────────────────────────────┘
```

- Name, number of steps, the first few step names, and run progress.
- **Status:** red if a step failed, else running, else green when all its steps that ran passed. Skipped steps count as done.
- A failed card also shows the name of the first failed step. Clicking that name opens the chapter and selects the step.
- Run progress is computed from the steps' `executionStatus` in one pass per update.

**5e. Using it.**
- Click the arrow, double-click the card, or press Enter on it: opens the chapter in place. The same closes it. Double-clicking the name renames it.
- Several chapters can be open. **Close all chapters** is in the canvas menu and the command palette.
- After opening, the view moves only if the chapter does not fit on screen.
- Which chapters are open is remembered per tab until the app closes.
- Steps inside an open chapter can be moved, edited and connected as usual. Cards and loose steps cannot be dragged, because Map places them.
- A new step dropped on an open chapter joins it. Anywhere else it stays loose until the next auto-layout.
- Cards cannot be deleted with the Delete key, because that would delete steps nobody can see. The menu has **Open**, **Rename** and **Ungroup**.
- To connect steps in two chapters, open both.
- Anything that jumps to a step (search, the run panel, a problem in the diagnosis, "edit selected step") opens its chapter first. Most end in `selectAndFrame` in `WorkflowCanvas.tsx`, so the chapter opens there. The jump in `useWorkflowPolling.ts:793` calls `setCenter` itself and moves to the same function.

**5f. Runs in Map.** No chapter opens or closes by itself. Cards show progress and the
camera follows phase 4 with cards as the bounds. In follow mode, a hidden step
counts as its card.

**5g. Minimap.** Draws what is on screen: cards when closed.

**Tests**
- `findChapters.test.ts`: subjects from URLs with placeholders and versions; a workflow with one subject gives no chapters; user frames are left alone.
- `mapView.test.ts`: **draw the map, send every kind of React Flow change through `toRealChanges`, and check that the saved workflow is unchanged.** This one matters most.
- Map → Rows asks first, then removes `auto` frames and keeps a renamed one. **Keep the map** changes nothing. With only named chapters there is no question.
- One e2e: choose Map, open a chapter, edit a step, reload, and check the edit is saved and positions are unchanged.

---

### Phase 6. MCP: one mandatory layout at the end of the edits

**6a. When layout runs.** Once, when the agent has finished editing:

1. The agent makes its edits. `workflows_create` and `workflows_patch` do not arrange anything any more.
2. Every write that adds, removes, rewires or regroups steps answers `layout: { "status": "pending" }`, with a reminder to finish with one `workflows_layout` call.
3. After its last edit, the agent calls `workflows_layout` once, with the layout and the chapter names.

| Agent call | Layout |
|---|---|
| Creates a workflow, or adds, removes, rewires or regroups steps | marked pending |
| Only edits config, names or variables | nothing to arrange |
| `repositionNodes` alone | moves exactly those steps, nothing pending |
| `workflows_layout` | arranges once and clears the mark |

**While edits are pending, nothing on the canvas jumps.** Stored steps keep their
place. A new step goes to the free spot nearest to the right of the step before it,
so steps never stack on top of each other. A position the agent sends is ignored.

**If the agent forgets, APIWeave arranges it.** This is what makes layout mandatory:

- Two minutes after the agent's last write to that workflow, APIWeave applies the workflow's current layout, else the user's default. Each new write restarts the wait. Quitting the app applies what is still pending.
- If the user moves steps or uses the wand first, the mark is cleared, so their arrangement is not replaced.
- This late layout saves a new `rev`. An agent that comes back with an old one gets the usual conflict and reads the workflow again.
- The marks live in `app/core/mcp/pendingLayouts.ts`, in memory. Only agent writes set them.

The `layout` option is removed from `workflows_create` and `workflows_patch`, from
`WorkflowGraphPatch` and from `bridge.ts`. Sending `layout: false` returns an error
that points to `workflows_layout`.

**Consequence to know about:** when an agent adds a step to a workflow the user
arranged by hand, the final layout replaces that arrangement. Version history
restores it.

**6b. The input of `workflows_layout`:**

```json
{
  "workspaceId": "...",
  "workflowId": "...",
  "type": "map",
  "chapters": [
    { "name": "Sign in", "nodeIds": ["login", "check_login"] },
    { "name": "Create order", "nodeIds": ["create_order", "check_order"], "color": "blue" }
  ]
}
```

- `type`: `rows`, `map` or `line`. Left out: the workflow's current layout, else the user's default.
- `chapters`: works with every type. Map folds them, Rows and Line draw them as frames.
- A listed step moves into that chapter. A chapter whose name already exists is reused and keeps its id and colour. Frames left empty are removed. Steps not listed keep their frame, and in Map the loose ones are grouped automatically.
- Named chapters are not `auto`, so they survive a switch to Rows.
- Errors name the entry, such as `chapters.1.nodeIds.0`: unknown step, a step in two chapters, a note or group id, a repeated name, an empty name or one above 60 characters.
- `direction` is removed.

**6c. The answer** says what was done, so the agent can improve the names:

```json
"layout": {
  "status": "applied",
  "type": "map",
  "chapters": [
    { "groupId": "g1", "name": "Sign in", "nodeCount": 2, "autoNamed": false },
    { "groupId": "g2", "name": "Orders", "nodeCount": 14, "autoNamed": true }
  ],
  "chaptersTotal": 2,
  "removedChapters": 0
}
```

At most 20 chapters are listed. `removedChapters` counts automatic chapters that
disappeared because the agent left Map: agents get this number where users get the
warning in 2c. Added to `McpWorkflowWriteResultSchema` and `projectWorkflowWrite`.
`workflows_get` outline also returns `canvasLayout` and whether a layout is pending.

**6d. What agents are told.** In `guide.ts` and `tools.ts`:

- **`MCP_INSTRUCTIONS`** (sent to every agent on connect), one line: "When all edits to a workflow are done, call `workflows_layout` once: required after adding, removing or rewiring steps. Never call it between edits."
- **Tool descriptions**, short, because every agent pays for them in context:
  - create and patch: "Does not arrange the canvas. After your last edit, call `workflows_layout` once."
  - layout: "Required once, after your last edit to a workflow's steps or edges; not between edits. `type`: rows (reads like a page), map (named chapters, folded) or line. Name map chapters with `chapters`. Changes nothing that runs."
- **`start-here`**: a new step in the loop, after the diagnosis is clean and before `runs_create`: arrange once. If a run then leads to more structural edits, arrange once more after the last of them.
- **`workflow-authoring`**, a new **Layout** section:
  - Finish every edit first, then arrange once. Config and name edits need no layout.
  - Use `rows` up to about 80 steps, and `map` above that, or when the workflow has clear stages. Use `line` only when asked.
  - Follow the user's request first, then the workflow's current layout. Do not switch an existing workflow's layout unless asked, or unless it outgrew Rows.
  - Name chapters by what they do for the user: "Sign in", "Create order", "Clean up". Not "Part 1" or "HTTP requests". Aim for 4 to 20 steps each, in run order.
  - Send the names in that one call. Call again only if the answer has `autoNamed: true` and you have better names.
  - When adding steps to a map, put them in an existing chapter with `parentId`, or name a new one in the final layout.
  - Do not send `position`. It is ignored.
  - The example from 6b.
- Remove `position` from the "insert a node" example, and the text about `layout: false`.
- `app/core/mcp/AGENTS.md`: one line saying that layout is mandatory, runs once after the edits, and has no opt-out.

Agents inside APIWeave use the same bridge, so they need nothing extra.

**Tests** (extend `mcp.test.ts` and the service tests)
- Three patches in a row move no stored step, stack no new one, and each answers `pending`. One `workflows_layout` then arranges them and clears the mark.
- An agent that never calls it: after two minutes (fake timers) the workflow is arranged with the user's default.
- The user moves a step while a layout is pending: nothing is arranged later.
- A map with two named chapters: both frames exist with those names, and the answer lists them.
- `layout: false` is refused, and a step in two chapters is refused with its path.
- Measure the tool catalogue with `harness/catalogue.ts` before and after, and note the growth here. Every agent pays for it on connect.

---

### Phase 7. Docs, with each phase

| File | Change |
|---|---|
| `docs/features/canvas.md` | new section **Arranging a Workflow**: layouts, wand menu, opening chapters, names when zoomed out |
| `docs/features/app-tour.md` | Settings › Canvas row, new commands |
| `docs/reference/architecture.md` | the shared layout, `canvasLayout`, and Map as a view |
| `app/DESIGN_SYSTEM.md`, `DESIGN.md` | layout menu, chapter card, levels of detail |
| `app/src/constants/tutorials/firstSteps.ts` | the list of commands |
| `CHANGELOG.md` | Added and Changed entries, including the removed `layout: false` and `direction` |

## 5. Not included

- Frames inside frames. Map has one level.
- Automatic layout while the user edits. Only the wand, imports and agents arrange.
- Rearranging existing workflows on upgrade. They stay as they are until the wand or an agent arranges them.
- A layout setting per project or workspace.
- Other layouts, such as Snake, Columns or a force graph.

## 6. Risks

| Risk | What we do |
|---|---|
| A Map screen position is saved | D9, `toRealChanges`, and the round-trip test in phase 5 |
| Found chapters are wrong | They are named and marked `auto`, easy to rename or ungroup, and agents name their own |
| Edges between rows are hard to follow | Cuts prefer places crossed by one edge; edges are spread; hovering highlights the path as today |
| An agent never calls `workflows_layout` | Each write reminds it, and APIWeave arranges after two minutes |
| An agent replaces a hand-made arrangement | Version history restores it, and the guide tells agents not to switch layouts |
| Zoomed-out names cost frames | One CSS variable per move, no React work; check with the canvas profile on 186 steps |
| A teammate on an older APIWeave opens a version 3 repository | The existing "update APIWeave" message appears |

## 7. Before starting

- `app/node_modules` is not installed in this worktree: run `npm ci` in `app/` first.
- Commit per phase after `test:changed`, `typecheck`, `lint` and `audit:types`.
