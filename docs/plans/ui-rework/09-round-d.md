# Round (d): Appearance, theme gallery, Runs tab, project move, node kind naming

> **Status:** design brief, not yet implemented. Written 2026-12-03 against
> `Kaysharp42/UI-rework` at `55b889f1` (working tree clean). Every `file:line`
> below was checked at that commit.
> **Inputs:** the round (d) design survey (screenshots 01–10, 1440×900, light
> and dark, mocked IPC; a throwaway harness, not in the repo),
> [`07-phase4-pages.md`](07-phase4-pages.md) §10.3 item 6,
> [`../ui-rework-plan.md`](../ui-rework-plan.md) §5 (invariants), `DESIGN.md`,
> `app/DESIGN_SYSTEM.md`.
> **Clean-room:** OpenMouse is AGPL-3.0. This brief describes layouts in our
> own words and names only our own components. Implementers never copy
> OpenMouse code, copy text or assets.

Paths are under `app/src/` unless they start with `app/`, `e2e/` (meaning
`app/e2e/`), `core/`/`shared/` (meaning `app/core/`, `app/shared/`) or `docs/`.

---

## 1. Goals

1. Theme choices live where people look for them: a **Settings › Appearance**
   page, picked by sight from a gallery of tiles that paint themselves.
2. Past runs are read **beside the canvas**, not over it. One **Runs** tab in
   the right panel holds the run list and the run timeline. Selecting a run
   loads it onto the canvas. Clicking a timeline row frames its node. Both run
   modals go.
3. One way to move a workflow to a project, on one IPC path, reachable from the
   canvas. The right panel's Settings tab goes, which frees its slot for Runs.
4. The node editor names the node's kind once.

Nothing here changes how a run executes, how a run is stored, or the save model
(700ms autosave + Save + Ctrl+S, invariant 7). The canvas stays mounted
(invariant 2), and the right panel's `Allotment` geometry
(`preferredSize 320`, `minSize 280`) does not change.

## 2. Owner decisions (2026-12-03), all as recommended

1. **Theme home:** add a new **Settings › Appearance** page with a **theme gallery**. It has 8 tiles that paint themselves: the 7 themes (light, dark, oled, mono, catppuccin-frappe, catppuccin-macchiato, catppuccin-mocha) plus a `system` tile split half light, half dark. The Canvas settings page loses its theme card. Don't rename any existing route.
   - Tile rules from the survey: tiles use only `--aw-*` tokens, because `dark:` classes and daisyUI follow only the page theme. The selected ring sits outside the tile, so it shows the app's accent and not the tile's.
   - The gallery must be keyboard-operable as a single-choice group, with correct radio-group semantics.
2. **The sidebar footer's theme button** keeps its quick popover unchanged.
3. **Runs tab, drop the modals.** This reverses Phase 4 owner decision #5; record that. Add a **Runs** tab in the right panel, holding the run list and the run timeline beside the canvas. Selecting a run loads it onto the canvas. Clicking a timeline row focuses its node. The run history and run timeline **modals are removed**.
   - **Parity is mandatory.** Inventory every feature of both modals and of every entry point that opens them: buttons, shortcuts, command palette entries, the run-follow pill, agent/MCP hooks if any, tutorials and e2e. Examples of features: filters, delete, pagination, status, durations, compare, export, the live run, data-driven iterations and call-workflow child runs. For each feature, say where it lives in the tab or whether it is dropped with a reason. Dropping a core feature is not allowed.
   - Say what happens with no workflow open, with a running run (live updates), and at the panel's minimum width (280px).
4. **Remove the right panel's Settings tab.** Add "Move to project…" to the canvas overflow menu using the sidebar's existing move dialog, so there is one dialog and one IPC path. Remove the now-unused path (`WorkflowSettingsPanel`, and `workflows.attachToCollection` if nothing else uses it; check the MCP whitelist `app/core/mcp/tools.ts` and all callers before removing a handler). Fix `tutorials/organize.ts:~136`.
5. **The node editor names the kind once, in the title bar.** Keep the title-bar kind badge. Drop the "Type:" badge and the repeated name (`NodeModal.tsx:~372-374`). The second row shows only kind facts (rule count, delay, merge strategy, target workflow) and disappears when there are none.

Decision 3 reverses `07-phase4-pages.md` §10.1 #5 ("Keep the modals
restyled"). Decision 1 supersedes §10.1 #8 ("Stays a dropdown under Canvas; no
gallery, no Appearance section in Phase 4"). Both are recorded there.

### 2.1 What the code says about decision 4

`workflows.attachToCollection` is **the path we keep**, not the one that
becomes unused:

- the sidebar's move dialog submits through it (`hooks/useSidebarRowActions.ts:118`);
- it is on the MCP whitelist (`core/mcp/tools.ts:183`) and the agent prompt
  names it (`core/mcp/prompts.ts:173`).

What `WorkflowSettingsPanel` uses instead is `projects.addWorkflow`
(`components/WorkflowSettingsPanel.tsx:57`) and `projects.removeWorkflow`
(`:81`). After slice P:

- `projects.addWorkflow` still has two renderer callers
  (`layout/Sidebar.tsx:201`, `pages/WorkspaceProjectPage.tsx:230`), so it stays;
- `projects.removeWorkflow` has no caller left. It is already excluded from MCP
  (`core/mcp/tools.ts:53-56`). Whether to delete it is open question Q2 (§10).

So slice P removes `WorkflowSettingsPanel` and the `WorkflowContext` plumbing
that only it used, and keeps `attachToCollection`.

---

## 3. Current state (verified at `55b889f1`)

### 3.1 Theme

- **Route.** `/:orgSlug/:workspaceSlug/settings/:section` renders
  `AppSettingsPage` (`App.tsx:444-451`). Section metadata is in
  `constants/appSettingsSections.ts:24-72`, and the lazy panels are in
  `pages/AppSettingsPage.tsx:19-56`. The sidebar's App list renders the metadata
  in key order (`layout/sidebar/SettingsContent.tsx:168`).
- **The picker under Canvas.** `organisms/CanvasSettingsPanel.tsx:49-69`: a
  `Card title="Appearance"` with one `SettingRow` "Theme" and a `ButtonSelect` of
  `THEME_OPTIONS`. Its description ends "The sidebar footer opens the same list."
  (`:53-55`). The Canvas subtitle starts "Theme, auto-save, …"
  (`appSettingsSections.ts:45`). The component's doc comment says "plus the
  app's appearance" (`:24`).
- **Footer popover.** `layout/ThemeMenu.tsx:34-142` is a Headless UI
  `RadioGroup` in a `Popover`, mounted twice (`layout/SidebarFooter.tsx:62,80`).
  It stays unchanged (decision 2). It holds **no** cross-reference text, so
  nothing in it changes.
- **Theme model.** `constants/interfaceThemes.ts:10-38`: `THEME_ORDER` (system
  plus the 7 ids), `THEME_LABELS`, `THEME_OPTIONS`, `interfaceThemeFor`.
- **Selectors.** These are plain attribute selectors, so a subtree can carry
  them itself:
  - `styles/base.css:15-16` `:root, [data-theme="apiweave"]` (light);
  - `:270-271` `.dark, [data-theme="apiweave-dark"]` (dark);
  - `:435`, `:485`, `:532`, `:587`, `:640`: the five `[data-interface-theme=…]`
    palettes;
  - `:695` `:root[data-interface-theme]`: the daisyUI mirrors, which apply at
    the root only.
- **Why a tile can paint itself.** Colour utilities are declared in
  `@theme inline` (`index.css:182`), for example `--color-surface:
  rgb(var(--aw-surface-rgb))` at `:204`. Tailwind inlines that `var()` into the
  utility, so `bg-surface` resolves `--aw-surface-rgb` **on the element that
  uses it**. A tile subtree that carries `data-theme` (plus
  `data-interface-theme`) declares its own `--aw-*`, and every colour utility
  inside it follows. Because the interface block is later in the file at equal
  specificity, it wins over the dark block on the same element. `dark:`
  utilities key off `<html>.dark` and daisyUI's mirrors are root-only, so
  neither works inside a tile.
- **Docs that name the old home:** `DESIGN.md` §2 Themes ("chosen from Settings >
  Canvas"). The tutorial `constants/tutorials/app.ts:35` lists the App section as
  "Agents, Canvas, MCP server, Updates", which was already stale.

### 3.2 Runs

- **Run history modal**: `components/HistoryModal.tsx` (385 lines), lazy at
  `WorkflowCanvas.tsx:177`, rendered at `:2438-2456`.
  - It fetches `runs.history` pages of 20 (`:33,60-86`), **once on mount**.
  - Rows are `ListRow`s (`:225-361`). Selecting a row calls `onSelectRun` and
    **closes** the modal (`:94-97`). Actions: "View run timeline" (`:302-312`),
    "Rerun failed branches" (`:313-328`), and an `ActionMenu` with Export
    JUnit XML, Export HTML report and Delete run…, shown only for finished runs
    (`:329-358`).
  - Also: "Clear history" (`:157-169`), "Load more" (`:170-182`), the count line
    (`:184-190`), and the loading, error and empty states (`:191-215`).
- **Run timeline modal**: `organisms/RunTimelinePanel.tsx` (328 lines), a
  `Modal size="xl"` (`:154-164`), lazy at `WorkflowCanvas.tsx:185`, rendered at
  `:2469-2479`.
  - It fetches `runs.get` **once** (`:60-85`).
  - Content: a `FigureStrip` with Duration, Nodes, Failed and Secrets
    (`:93-109,187`); "Secrets used" (`:189-219`); the "Waterfall" card
    (`:221-287`); and the selected row's card (`:289-322`).
  - Rows come from `utils/runTimeline.ts` `buildTimeline` (`:16-68`).
- **Canvas state for both:** `showHistory`/`historyRunId` (`WorkflowCanvas.tsx:458,461`)
  and `timelineRunId` (`:507`). `showHistory` also counts as an editor overlay
  (`:555-560`), which suspends the clipboard shortcuts.
  `timelineNodeLabels` (`:1885-1893`) maps node id to label for the timeline.
- **Entry points:**
  - toolbar "Run history" `CanvasToolbarButton`
    (`organisms/CanvasToolbarSecondaryActions.tsx:35-43`), inline at the
    `labels` and `icons` densities (`organisms/canvasToolbarUtils.ts:17`);
  - ⋯ menu "Run history" at `compact` density
    (`organisms/CanvasToolbarOverflowMenu.tsx:99-105`);
  - command palette `workflow.history` "Open run history"
    (`commands/registry.ts:82-88`, wired at `WorkflowCanvas.tsx:1975`);
  - **Call workflow node** jump: `nodes/CallWorkflowNode.tsx:33-45` sets
    `CanvasStore.pendingHistory`, and the callee canvas opens the modal on that
    run (`WorkflowCanvas.tsx:775-783`);
  - **Project page** run cards: `pages/WorkspaceProjectPage.tsx:322-330`, also
    through `pendingHistory`.
  - There is no keyboard shortcut. The run-follow pill
    (`WorkflowCanvas.tsx:2167-2174`, `molecules/RunFollowPill.tsx`) only
    resumes the camera and opens no run view. The agent run toast
    (`hooks/useAgentRunNotice.ts:60-66`) only opens the tab. No MCP tool opens
    either modal (no reference in `core/mcp/`).
- **Loading a run.** `loadHistoricalRun` (`hooks/useWorkflowPolling.ts:1061-1084`)
  fetches `runs.get`, resets the choreography and paints statuses without
  pacing. It sets `currentRunId`, which the hook returns (`:1108`) but
  `WorkflowCanvas` does not read today (`:602-625`). On failure it does nothing.
- **Live run.** `attachToRun` sets `currentRunId` (`useWorkflowPolling.ts:623`)
  and `RunStatusStore.begin` (`:629`). `run.finished` calls
  `RunStatusStore.finish` after the playback settles (`:563-566`). Runs an agent
  starts are adopted through `onRunStarted` (`:942-950`) and on mount
  (`:965-984`). `onRunProgress(runId, cb)` (`utils/apiweaveClient.ts:927`) can
  have many subscribers: preload adds one IPC listener each
  (`app/electron/preload.ts:103-104`).
- **Framing a node** goes through `CanvasStore.focusNode(workflowId, nodeId)`
  (`stores/CanvasStore.ts:125-126`). The canvas consumes it once hydrated and
  calls `selectAndFrame`, or toasts "That node is no longer in this workflow."
  (`WorkflowCanvas.tsx:1156-1172`). `selectAndFrame` suspends the run camera
  (`:1033-1053`), so the follow pill appears mid-run.
- **The panel boundary.** The right panel is a sibling of `WorkflowCanvas`,
  inside `layout/WorkspaceCanvasPane.tsx`. Its tab bodies are prop-less lazy
  components (`:27-31,113`). So `loadHistoricalRun`, `selectAndFrame` and
  `timelineNodeLabels` cannot reach a tab body through props. A store bridge is
  needed (§5.4). The survey's "same `loadHistoricalRun`" does not mention this.
- **Panel state** is `useState` in `layout/Workspace.tsx:62-63`
  (`showVariablesPanel`, `activePanelTab`). The panel is closed by default, and
  "Show panel" lives in `AddNodesPanel.tsx:38-46`; its tooltip reads "Show side
  panel (Variables, Functions, Settings)".

### 3.3 The right panel's Settings tab

- Tabs: Variables, Functions, Settings (`layout/WorkspaceCanvasPane.tsx:20-31`).
- `components/WorkflowSettingsPanel.tsx:24-167`: a `Card` with one `SettingRow`
  "Project" and a `ButtonSelect`. It calls `projects.addWorkflow` (`:57`) and
  `projects.removeWorkflow` (`:81`). It reads the `WorkflowContext` collection
  fields: `collections`, `isLoadingCollections`, `refreshCollectionsAndWorkflows`,
  `currentCollection`, `currentCollectionId`, `setCurrentCollectionId`.
  **Nothing else reads those fields** (checked by grep). The provider also
  fetches the project list on every canvas mount, and again on every
  `collectionVersion` bump (`contexts/WorkflowContext.tsx:150-164,208-217`), only
  to feed them.
- The sidebar's "Move to project…" (`layout/sidebar/rowContextMenus.ts:89-95`)
  opens `organisms/MoveToProjectDialog.tsx`. It submits through
  `workflows.attachToCollection` (`hooks/useSidebarRowActions.ts:108-138`),
  **without** updating the open tab's copy of the workflow. Saves never send
  `collectionId` (`utils/apiweaveClient.ts:213` omits it), so a stale tab copy
  cannot undo a move. It does show a stale "current project" in the dialog
  until the next save.
- **The canvas ⋯ menu does not exist at the widest density.**
  `canvasToolbarUtils.ts` sets `showOverflow: density !== "labels"`. This is
  open question Q1.
- **Stale copy:**
  - `constants/tutorials/organize.ts:136` "switch the right-side panel to
    Settings, open the Projects section and use Add to Project …";
  - `docs/features/projects.md:71` "Open the right-side panel and switch to
    **Settings**";
  - `AddNodesPanel.tsx:38`, the tooltip above;
  - `molecules/Panel.tsx:14`, a comment naming `WorkflowSettingsPanel`.

### 3.4 Node editor kind naming

- Title bar: the kind icon in a well, the name `Input`, and `Badge
  {nodeKindName(nodeType)}` (`node-modal/NodeModalTitleBar.tsx:46-66`; the
  badge is at `:64-66`).
- Request-bar row: HTTP gets the method and URL; every other kind gets
  `renderTypeBar` (`NodeModal.tsx:636-638`). `renderTypeBar`
  (`NodeModal.tsx:322-377`) renders:
  - `Badge` "Type: {kind}" (`:332-334`);
  - the kind facts: assertion rule count (`:335-345`), delay (`:346-353`),
    merge strategy (`:354-361`) and Call workflow target (`:362-370`);
  - a `span` with `node.data.label` (`:371-373`).
- **Finding not in the survey:** the merge fact reads "Strategy: all", the
  *stored* value (`:358`), not the option's name ("Wait for all",
  `node-modal/MergeConfigPanel.tsx:61-90`, sentence-cased in L9).
- `NodeModalRequestBar` (`node-modal/NodeModalShell.tsx:17-23`) always renders,
  so it has to learn to render nothing.

---

## 4. Runs parity inventory

Every feature of both modals and of every entry point, and where it lives
afterwards. "Run view" is the Runs tab's view of one run (§5.4).

| # | Feature today | Where (today) | After round (d) |
|---|---|---|---|
| 1 | Toolbar "Run history" button, inline at `labels`/`icons` density | `CanvasToolbarSecondaryActions.tsx:35-43` | Toolbar button **"Runs"** (same icon `ListChecks`, same density rule). Opens the panel on the Runs tab, list view, and moves focus into it |
| 2 | ⋯ menu "Run history" at `compact` | `CanvasToolbarOverflowMenu.tsx:99-105` | ⋯ menu item "Runs", same behaviour as #1 |
| 3 | Command palette "Open run history" (`workflow.history`, when hydrated) | `commands/registry.ts:82-88` | Same id. Title "Show runs", keywords `history`, `runs`, `previous`, `timeline`, same `when`. Action = #1 |
| 4 | Keyboard shortcut | none | none (not added) |
| 5 | Call workflow node opens the callee's run: modal opens, the row is highlighted, scrolled to and badged "Linked run" | `CallWorkflowNode.tsx:33-45`, `WorkflowCanvas.tsx:775-783`, `HistoryModal.tsx:222-252` | The callee canvas opens the panel on Runs, **loads that run onto the canvas** and shows its run view. The list marks it "On canvas" and scrolls to it. If the callee has a live run, see Q3. Q5 asks whether the load is wanted |
| 6 | Project page "open run" | `WorkspaceProjectPage.tsx:322-330` | Same path as #5 |
| 7 | Paging: 20 per page, "Load more", cursor | `HistoryModal.tsx:33,60-86,170-182` | Same, at the foot of the list view |
| 8 | Count line "N runs, newest first" (with "+" when there are more) | `:184-190` | Same, in the list header |
| 9 | Status per run (Passed / Failed / Cancelled / Running / Pending / Interrupted, the shared map) | `:232-235` | Same `StatusBadge` from `RUN_STATUS_BADGE` |
| 10 | Relative time, absolute in `title` | `:238-245` | Same |
| 11 | Duration, trigger, "Rerun of …", "Iteration i/n", "N nodes failed" | `:253-299` | Same meta line (it wraps) |
| 12 | Select a row = load it onto the canvas, modal closes | `:94-97` | Select a row = load it onto the canvas and open its run view. The panel stays |
| 13 | Per-row "View run timeline" | `:302-312` | Folded into #12: the run view *is* the timeline |
| 14 | "Rerun failed branches" (failed runs with failed nodes) | `:313-328` | Same icon button on the row, and in the run view header |
| 15 | Export JUnit XML / HTML report (finished runs only) | `:329-358`, `exportReport` `:118-125` | Same `ActionMenu`, on the row and in the run view header |
| 16 | Delete run… with confirm | `:345-356,368-382` | Same. Deleting the run the run view shows returns to the list. The canvas keeps what it painted, as today |
| 17 | Clear history (confirm; runs in progress are kept) | `:157-169,375-378` | Same, list header |
| 18 | Loading / error / empty | `:191-215` | Same, with copy "Loading runs…" |
| 19 | Filters | none in the modal (`runs.history` accepts `status`, `core/ipc/handlers/runs.ts:95`, but no UI uses it) | Not added. Nothing to drop |
| 20 | Compare runs | does not exist | Not added. Nothing to drop |
| 21 | Live list: the modal fetched once and went stale while open | `:84-86` | **Improved:** the list refetches page 1 when a run of this workflow starts (any source, `onRunStarted`) and when this canvas's run finishes (`RunStatusStore`) |
| 22 | Timeline header status | `RunTimelinePanel.tsx:159-163` | Run view header |
| 23 | FigureStrip: Duration (— while running), Nodes, Failed (error tone), Secrets | `:93-109,187` | Same. `FigureStrip` already drops to two columns under 560px |
| 24 | Secrets used: resolved/missing badges with scope; values never shown | `:189-219` | Same card |
| 25 | Waterfall axis (0ms … total) | `:222-234` | Same |
| 26 | Rows: node name (id fallback, id in `title`), positioned bar, colour by status (running amber, unknown muted), duration, status badge | `:235-286` | Same content, laid out in two lines when the card is narrow (§5.4) |
| 27 | Duration-only bars for runs recorded before per-node timestamps | `runTimeline.ts:26-33` | Same (`buildTimeline` unchanged) |
| 28 | Row toggles a details card (`aria-pressed`) | `:244-258` | Same, and the click also **frames the node on the canvas** (`CanvasStore.focusNode`) |
| 29 | Details: Duration, Started, Finished, Status code, error `Notice`, "Secrets referenced" | `:111-151,289-322` | Same card |
| 30 | Timeline loading / error / "No execution data" | `:166-184` | Same, plus a **Retry** button on error |
| 31 | Timeline of a live run fetched once | `:60-85` | **Improved:** refetched as nodes finish (§5.4) |
| 32 | Node names from the canvas (`timelineNodeLabels`) | `WorkflowCanvas.tsx:1885-1893` | From the tab's workflow (`TabStore`: `draft ?? workflow`, `nodes[].nodeId/label`). An unsaved rename shows after the next autosave. The id fallback is unchanged |
| 33 | Data-driven iterations: one run per row, "Iteration i/n"; the canvas adopts each iteration in turn | `HistoryModal.tsx:280-291`; `useWorkflowPolling` | Same rows. The run view follows the canvas to each new iteration's run (§5.4) |
| 34 | Load-test iterations (`LoadRunDialog`): rows whose node results are cleared (`core/repositories/RunRepository.ts:450-462`) | history rows | Same rows. The run view shows figures and "No execution data", as the modal did. `LoadRunDialog` is untouched |
| 35 | Call workflow child runs: runs of the callee workflow | callee's history | Same: listed in the callee's Runs tab, reached by #5 |
| 36 | Agent/MCP runs | adopted on the canvas (`useWorkflowPolling.ts:942-984`); the toast opens the tab | Unchanged. They appear in the list through #21. No MCP tool opened the modals, so there is nothing to re-point |
| 37 | Run-follow pill | resumes the camera only | Unchanged. A waterfall row click mid-run suspends follow (as any framing does), so the pill shows |
| 38 | Modal keyboard: focus trap, Escape closes, focus returns to opener | `Modal` | Non-modal panel: no trap. "All runs" returns from the run view to the list. Collapse closes the panel. Focus rules in §5.4 |
| 39 | `showHistory` counted as an editor overlay (clipboard shortcuts off while open) | `WorkflowCanvas.tsx:555-560` | Removed with the modal. Inside the panel's buttons and lists the shortcuts work as they do anywhere outside a text field |
| 40 | Toolbar "Rerun failed" / "Run from failed node" | `WorkflowCanvas.tsx:2227-2230` | Unchanged (not part of the modals) |
| 41 | Tests | `HistoryModal.test.tsx`, `organisms/__tests__/RunTimelinePanel.test.tsx`, `__tests__/ImportDialogs.a11y.test.tsx:29-42`, `CallWorkflowNode.test.tsx:17,42-83`, `WorkspaceProjectPage.test.tsx:153,255`, `CanvasToolbar.test.tsx:156-165`, `registry.test.ts:17` | Moved onto the new pieces in R1–R3 (§7) |
| 42 | e2e | `e2e/node-canvas-visual.spec.ts:1458-1485` ("opening a run from history paints its outcome") | Rewritten for the Runs tab in R3. The list keeps the accessible name "Run history", so the row locator stays |
| 43 | Tutorials | `constants/tutorials/debugAndObserve.ts:63-66,140-143,154-159,173`; `controlFlow.ts:304` ("Check the run timeline") | Rewritten in R3 (the timeline is still "the run timeline", now in the Runs tab) |
| 44 | User docs | `docs/features/visualization-and-debugging.md:26-27,112` | Rewritten in R3 |

**No core feature is dropped.** #13 and #39 go away as mechanisms; their
purpose is covered by #12 and by the panel being non-modal.

---

## 5. Design per surface

Rules for every surface: `DESIGN.md` §5 (cards, rows, notices, side panels),
the One Voice Rule (the accent only marks what you can act on or what is
current) and the No-Accent Canvas Rule (nothing here draws on the canvas; the
Runs tab is chrome). No `dark:` utilities, no bare `rounded*`, no new
`role="status"`, no `backdrop-blur` (the `07` §9.1 grep checks apply).

### 5.1 Node editor (slice N)

- Title bar unchanged: icon well, name `Input`, kind `Badge`.
- `renderTypeBar` returns **only** the kind facts, as `Badge secondary sm`
  with their icon and tooltip, as today:
  - assertion: "N rule(s)" (also "0 rules": a count is a fact);
  - delay: the formatted duration;
  - merge: the strategy's **name** ("Wait for all", "Wait for any", "First
    completes", "Conditional") with the `GitMerge` icon and the tooltip "Merge
    strategy used to synchronize incoming branches." The word "Strategy:" goes;
  - Call workflow: the target's name, then its id, then "No target".
- Kinds with no facts (SSE, WebSocket, gRPC, Browser): `renderTypeBar` returns
  `null`, and the shell renders **no** request-bar row. Nothing takes its
  56px, and the tabs row moves up.
- Strategy names come from one map: new `constants/MergeStrategyNames.ts`
  (`Record<NodeModalMergeStrategy, string>`). `MergeConfigPanel`'s
  `STRATEGY_OPTIONS` titles read it, so the badge and the panel cannot drift.
- a11y: the dialog title is still "Edit {name}"
  (`NodeModalTitleBar.tsx:50`). Nothing else names the kind for speech, which
  is the point.

### 5.2 Right panel without Settings; "Move to project…" (slice P)

- Tabs: **Variables, Functions** (P), then **Variables, Functions, Runs** (R2).
  `PanelTabs textOnly` as today.
- "Move to project…" (`FolderInput` icon, the sidebar's label) in the canvas
  ⋯ menu, last, after a `MenuSeparator`. It opens the same
  `MoveToProjectDialog` with:
  - `workflowName` = the tab workflow's name;
  - `workspaceId` = the scope's;
  - `currentProjectId` = the tab workflow's `collectionId ?? null`.
- One submit function for both callers, new `utils/moveWorkflowToProject.ts`:

  ```ts
  export async function moveWorkflowToProject(
    workspaceId: string, workflowId: string, projectId: string | null,
  ): Promise<void>
  ```

  It calls `apiweave.workflows.attachToCollection`, then
  `useTabStore.getState().updateTabWorkflow(workflowId, updated)` when that
  tab is open (this fixes the sidebar's stale tab copy), then the existing
  toasts ("Workflow moved to project" / "Workflow removed from its project").
  It throws on failure. The sidebar keeps its own `reportFailure` and
  `refreshAll`. The canvas reports failure with `toast.error("Failed to move
  workflow")` and calls `useSidebarStore.getState().signalWorkflowsRefresh()`
  on success.
- States: the dialog already has loading (its select), unchanged-disables-Move,
  and in-flight (`isMoving`). Nothing new.
- At the widest density the ⋯ menu does not exist today (§3.3). Q1 decides.
  The brief assumes **Q1-A**: the ⋯ button is rendered at every density, and
  at `labels` it holds only "Move to project…".

### 5.3 Settings › Appearance and the gallery (slices A1, A2)

**Page (A1).** New section `appearance`:

- icon `Palette`, title "Appearance", subtitle "Theme for the whole app";
- key order puts it after `agents` (alphabetical, About stays last);
- one `Card title="Theme"` in the standard 880px column.

In A1 the card holds the existing `SettingRow` + `ButtonSelect`, moved from
Canvas. The description loses "The sidebar footer opens the same list." and
reads: "Follow system switches with your OS light or dark setting. A named theme
stays put." Canvas loses the Appearance card. Its subtitle becomes "Auto-save,
drag, zoom and snap behaviour", and its doc comment loses "plus the app's
appearance".

**Gallery (A2)** replaces the `SettingRow` inside the card. The card gets
`description` "Pick a theme. Follow system switches between Light and Dark with
your OS." and the gallery as its body.

- **Group:** Headless UI `RadioGroup` (`value` = `themePreference`, `onChange`
  = `setThemePreference`, both from `AppContext`), labelled by the card title
  (`aria-labelledby` on the card heading's id). This gives
  `role="radiogroup"`, one `role="radio"` per tile with `aria-checked`, a
  roving tab stop on the checked tile, arrows that move **and select** (with
  wrap, like `ThemeMenu`), and Space to select. Tab leaves the group. No
  Home/End (the ARIA radio pattern does not require them).
- **Grid:** `@container`, `grid grid-cols-2 gap-3`, `@[520px]:grid-cols-4`. In
  the 880px column that is 4×2. Order is `THEME_ORDER` (system first).
- **Tile = `Radio`**, rendered as a `<div>` (Headless sets role, tabindex and
  keys):
  - `rounded-(--aw-radius-lg) p-1.5`, transparent at rest,
    `hover:bg-surface-hover`;
  - **selected:** `ring-2 ring-(--aw-primary)` on this outer element, in the
    **app's** scope, so it shows the app's accent (One Voice: the current
    choice);
  - **keyboard focus:** `focus-visible:outline-2 outline-offset-2
    outline-(--aw-primary)`. Arrows select as they move, so the two mostly
    coincide; the outline sits outside the ring, so both read;
  - inside it: the **preview** (scoped, `aria-hidden`), then the **caption**
    (app scope).
- **Preview** (`aspect-[16/10] w-full overflow-hidden rounded-(--aw-radius-md)`,
  `border border-border`): a `<span>` carrying the scope attributes from a new
  helper in `constants/interfaceThemes.ts`:

  ```ts
  /** The attributes a subtree needs to paint `theme` on its own. */
  // ThemeId (@shared/types/ThemeId): the 7 ids, without "system".
  export function themeScopeAttributes(theme: ThemeId): {
    "data-theme": "apiweave" | "apiweave-dark";
    "data-interface-theme"?: InterfaceTheme;
  }
  ```

  The helper returns `light` → `apiweave`; `dark` → `apiweave-dark`; the other
  five → `apiweave-dark` plus their id. It paints a small app, using only
  utilities that resolve through `--aw-*` (`bg-surface`, `bg-surface-raised`,
  `bg-surface-sunken`, `bg-primary`, `bg-text-primary`, `bg-text-secondary`,
  `bg-status-success`, `bg-status-error`, `bg-status-running`, `border-border`),
  as built:
  - ground `bg-surface`;
  - a `bg-surface` sidebar along the left 22%: the active row is raised
    (`bg-surface-raised`) and carries the theme's accent dot beside its text
    bar; three muted text bars follow;
  - a `bg-surface-sunken` canvas joined to it by a 1px `border-l` seam: a
    neutral three-node fork (one node splitting to two) drawn with hairline
    edges, each node raised (`bg-surface-raised`) and carrying a success,
    error or running dot;
  - a raised floating toolbar along the canvas's top, its Run button the
    tile's accent — the only colour on the canvas side, because accent is
    chrome and never on the graph;
  - no text anywhere in the picture.

  The preview has no text, no `dark:`, no daisyUI class and no shadow token
  (shadows compose at `:root` in places). Sizes are in `%`/px inside the
  preview only.
- **System tile:** the preview is two halves, each `absolute inset-y-0 w-1/2
  overflow-hidden`. The left half is scoped light and the right half scoped
  dark. Each holds the same preview drawn at the full tile width; the right
  one is offset `-100%` of its half, so the two halves join into one picture
  split down the middle. A 1px `bg-border` seam (app scope) sits between them.
- **Caption:** `mt-1.5 flex items-center gap-1.5 text-body`, the
  `THEME_LABELS` name (`truncate`). When checked: `font-semibold` and a
  `Check` icon `text-primary` (same as `ThemeMenu.tsx:114-131`). For the system
  tile, a second line in `text-xs text-text-secondary`: "Now Light" or "Now
  Dark" from `AppContext.darkMode`.
- **Accessible name:** the caption's label (`Radio` gets `aria-label` =
  `THEME_LABELS[id]`; the preview is `aria-hidden`).
- **States:** no loading (the preference is local). The tiles are static: no
  motion, so nothing to reduce.
- **Every theme:** each tile looks the same whatever the page theme. A light
  tile on a dark page still shows light; only the ring and caption follow the
  page. The ring must reach 3:1 against the card (`--aw-surface-raised`) in all
  7 themes; the accent already clears 4.5:1 as text on surfaces
  (`theme-contrast.test.ts`), so this is a check, not a change.

### 5.4 Runs tab (slices R1–R3)

**Body:** new `components/RunsPanel.tsx` (default export for the lazy map).
One scroll region (`h-full overflow-y-auto p-3`, Side Panels rule). It has two
views; the recommendation for Q4 is this drill-in:

**List view** (default):

- **Header** (in the scroll flow, `flex flex-wrap items-center justify-between
  gap-2`): the count line (`text-xs text-text-secondary tabular-nums`, as
  `HistoryModal.tsx:185-189`) and "Clear history" (`Button ghost intent=error
  xs`, `Trash2`) when there are runs.
- `Notice tone="error"` under it on a failed load, delete or export.
- `RowList ariaLabel="Run history"` of `ListRow onSelect` (the shared row,
  §6 R1). Changes from the modal's row:
  - leading `StatusBadge xs` at its natural width (no `w-24` column: 280px
    cannot spare it);
  - the run on the canvas is `selected` and badged `Badge secondary xs` **"On
    canvas"**, which replaces "Linked run". It is scrolled into view once, when
    the list mounts;
  - actions: "Rerun failed branches" `IconButton` (failed with failed nodes)
    and the `ActionMenu` (finished runs), exactly as the modal. "View run
    timeline" goes (#13).
- "Load more" (`secondary sm fullWidth loading`) at the foot.
- **Empty:** `EmptyState` with `ClipboardList`, "No runs yet", "Run this
  workflow to see its results here." **Loading:** `Spinner` + "Loading runs…",
  with `aria-busy` on the list region. **Error:** the `Notice`, never an empty
  state.

**Run view** (after a row is selected, or when the canvas advances the live run
this view is already following):

- **Head:** `Button ghost xs` with `ArrowLeft`, "All runs". Then a row with the
  run's `StatusBadge`, the relative time as an `h2`
  (`text-heading font-semibold`, `tabIndex={-1}`, absolute time in `title`),
  and at the right the same Rerun failed `IconButton` + `ActionMenu` as the
  row. The meta line under it is the row's (duration, trigger, rerun of,
  iteration).
- **Body:** the extracted timeline (R1) with `FigureStrip`, Secrets used,
  Waterfall and the selected row's card, as the modal had them
  (`RunTimelinePanel.tsx:186-322`).
- **Waterfall at narrow widths:** the card is an `@container`.
  - Under `@[480px]` each row is two lines: line 1 has the node name
    (`truncate`, `min-w-0 flex-1`), the duration (mono `text-2xs`) and the
    `StatusBadge xs`; line 2 is the full-width track (`h-2`). The axis row
    spans the track's width (no name column).
  - At `@[480px]` and up, the modal's single-line layout comes back
    (`w-36` name, track, `w-16` duration, `w-24` status). A user who drags the
    panel wide gets the old waterfall.
- **Row click:** toggles the details card, as today, **and** calls
  `useCanvasStore.getState().focusNode(workflowId, nodeId)` when the row
  becomes selected (not when it is deselected). Focus stays on the row button.
  A node deleted since the run gets the canvas's existing toast and the details
  card still opens.
- **Loading:** `Spinner` + "Loading run…". **Error:** `Notice tone="error"`
  "Could not load this run." with a `Button secondary xs` "Retry".
  **Empty:** a running or pending run with no results shows a neutral
  "Waiting for the first node to finish…" line (no spinner, no accent); a
  finished run keeps `EmptyState` "No execution data", "This run recorded no
  node results." (load-test iterations, a run cancelled before any node).
- **Focus:** selecting a row moves focus to the run view's `h2`. "All runs"
  returns to the list and focuses that run's row (`ListRow` button) if it is
  still listed, else the list.

**Selection and the canvas — one source of truth.** The run on the canvas is
what the tab shows as current.

- `CanvasStore` gains `shownRuns: Readonly<Record<string, string>>` (workflow
  id → run id) and `setShownRun(workflowId, runId | null)`. `WorkflowCanvas`
  publishes `currentRunId` from `useWorkflowPolling` into it (an effect), and
  clears its entry on unmount.
- `CanvasStore.pendingHistory` / `openWorkflowHistory` / `clearPendingHistory`
  become `pendingRun` / `openWorkflowRun(workflowId, runId)` /
  `clearPendingRun` (renamed in R3; in R2 the Runs tab uses the new pair while
  the old one still serves the modal). `WorkflowCanvas` consumes `pendingRun`:
  1. it calls `onOpenRunsPanel()` (the panel opens on Runs, run view of that
     run);
  2. once `isHydrated` **and** the canvas's mount-time `runs.getLatest`
     in-progress check has settled, it calls `loadHistoricalRun({ runId })` and
     then clears the request. Today's `pendingHistory` effect does not wait for
     hydration (it only opened a modal). Loading before either would be
     overwritten by hydration or by the run this canvas is about to adopt;
  3. if `RunStatusStore.byWorkflow[workflowId]?.phase === "running"`, it does
     **not** load (Q3-A): the panel shows the run and an info `Notice` "The
     canvas is showing the live run. This run is shown here only."
- A row select in the tab calls `openWorkflowRun(workflowId, runId)`. The
  Call workflow node and the project page call the same function (R3). One
  path for all three.
- The run view shows `viewRunId` (local state). It is set on row select. It
  follows `shownRuns[workflowId]` **only while it is already showing the live
  run**: a data-driven run's next iteration, or a run the canvas is narrating
  as it advances, keeps the view in step. A live run that starts while a past
  run is open does not take the view over — that past run stays, with the
  Q3-A notice — and any other open run stays put. The one exception is a rerun
  started from this view's own "Rerun failed branches" button: the canvas
  opens that new run, by id, once it has started, and the view follows it to
  its finish. The
  list view never switches on its own.

**Live updates.**

- **List:** `hooks/useRunHistory` refetches page 1 (the cursor resets) when:
  - `onRunStarted` fires for this workspace and workflow;
  - this workflow's `RunStatusStore` entry changes phase;
  - after delete or clear (as today).
- **Run view:** `hooks/useRunRecord(workspaceId, runId)` fetches `runs.get`.
  While the run's status is `pending` or `running`, it subscribes
  `onRunProgress(runId)` and refetches on every `node.status` with a terminal
  status and on `run.finished`. It keeps at most one request in flight plus one
  trailing request, and unsubscribes after the `run.finished` refetch.
  Duration reads "—" until then (as today, `RunTimelinePanel.tsx:97-100`).
  Running bars are amber (`rowColor`, unchanged).

**No workflow open.** The right panel does not exist without an active tab
(`Workspace.tsx:138-158` renders the empty state instead), so the Runs tab
cannot be reached. A Call workflow or project-page jump opens the tab first;
the canvas mounts and consumes `pendingRun`. If the scope's `workspaceId` is
not ready yet, the tab shows the loading state and fetches nothing.

**280px minimum.**

- The tab strip "Variables · Functions · Runs" is shorter than today's
  "Variables · Functions · Settings", so it fits (`WorkspaceCanvasPane.tsx:18-19`).
- The body is 256px wide (280 − 2×12). Row: badge (~70px "Interrupted") +
  title + two 24px actions; the meta line wraps (`metaWrap`).
- `FigureStrip` shows 2 columns, and the waterfall is two-line.
- `KeyValueList` uses `layout="stacked"` under `@[320px]` (the timeline card
  container); the component already has it.
- The header wraps "Clear history" under the count when needed.

**Toolbar/command opening.** `WorkflowCanvas` gets a new prop
`onOpenRunsPanel: () => void` from `WorkspaceCanvasPane`. It sets the active
tab to `"runs"` and opens the panel. The toolbar button, the ⋯ item and the
command call it and also set `CanvasStore.pendingRunsFocus = true`. The
`RunsPanel` consumes that once mounted (like `pendingFocus`) and focuses its
root (`<section aria-label="Runs" tabIndex={-1}>`). Opening a panel tab by
clicking it does not move focus (unchanged).

**Every theme.** Chrome only: panel materials, `ListRow`, `Card`, the status
tokens. Status colours keep the shared map (running amber, never `info`). The
selected waterfall row stays `bg-surface-hover` with `aria-pressed`; the
selected run row stays the `ListRow` selected plate. No accent wash
(One Voice).

---

## 6. Slices

### 6.1 How every slice runs

As `07` §9.1:

- one agent per slice in the shared worktree; agents do **not** commit, stash
  or push;
- a slice edits **only** the files in its row, and if it needs another file it
  stops and asks;
- it runs its own tests while working and the full gate at the end, from
  `app/`:

  ```bash
  npm test
  npm run typecheck
  npm run lint
  npm run build:app
  npx playwright test e2e/accessibility.spec.ts e2e/node-canvas-visual.spec.ts
  ```

  plus the e2e specs in its row, then `graphify update .` from the repo root;
- it reports the `07` §9.1 grep counts for the files it touched.

Screenshots go to the evidence directory through `captureEvidence`
(`AW_EVIDENCE_DIR` override, `e2e/fixtures/desktop.ts`), at 1440×900 unless
stated, in **light and dark**. Theme slices also shoot Catppuccin Mocha.

### 6.2 Order

```text
Wave 1, in parallel:   N   P   A1   R1
                            │    │    │
Wave 2, in parallel:        │   A2    │      (A2 after A1)
                            └────┬────┘
                                R2           (after P and R1)
                                 │
                                R3           (after R2)
```

Why: P and R2 both edit `WorkspaceCanvasPane.tsx`, `WorkflowCanvas.tsx`,
`AddNodesPanel.tsx` and the toolbar. R2 builds on R1's extracted pieces. A2
replaces what A1 placed and shares `e2e/settings-pages.spec.ts` with it. N
touches no file any other slice touches. A2 can run beside R2 or R3.

### 6.3 Files more than one slice touches

| File | Slices | How it stays safe |
|---|---|---|
| `types/index.ts` | N, P, A2, R1, R2, R3 | one-line export edits only; rebase before commit |
| `components/WorkflowCanvas.tsx` | P, R2, R3 | serial (P → R2 → R3); each makes only its named change |
| `layout/WorkspaceCanvasPane.tsx`, `AddNodesPanel.tsx` | P, R2 | serial |
| `organisms/CanvasToolbar*.tsx`, `canvasToolbarUtils.ts`, their props types and tests | P, R3 | serial |
| `stores/CanvasStore.ts`, `types/CanvasState.ts` | R2, R3 | serial |
| `organisms/AppearanceSettingsPanel.tsx` (+ test), `e2e/settings-pages.spec.ts` | A1, A2 | serial |
| `DESIGN.md`, `app/DESIGN_SYSTEM.md` | A1, A2, P, R3 | each edits only its own rows/paragraph; rebase |
| `docs/plans/ui-rework-plan.md` | every slice (its checkbox) | one line each; the orchestrator ticks them |

Every other file belongs to one slice.

### 6.4 Slice N: the node editor names the kind once

**Files:**

- `components/NodeModal.tsx`: `renderTypeBar` (`:322-377`). Drop `:332-334`
  and `:371-373`. Merge badge → `GitMerge` + `MERGE_STRATEGY_NAMES[…]`. Return
  `null` when no fact applies (SSE, WebSocket, gRPC, Browser). Drop the outer
  `justify-between` wrapper, which only existed for the label span.
- `components/node-modal/NodeModalShell.tsx`: render `NodeModalRequestBar`
  only when `requestBar != null`.
- `types/NodeModalShellProps.ts`: `requestBar: ReactNode` stays `ReactNode`
  (it already allows `null`); fix the doc comment to say a null bar renders no
  row.
- new `constants/MergeStrategyNames.ts` (`MERGE_STRATEGY_NAMES`).
- `components/node-modal/MergeConfigPanel.tsx`: the `STRATEGY_OPTIONS` titles
  read the map.

**Tests:**

- new `components/node-modal/NodeModalTypeBar.test.tsx` (render `NodeModal`
  per kind):
  - assertion: no text "Type:", the kind name appears exactly once in the
    dialog (the title badge), "2 rules" is shown, and the node label appears
    only in the name input;
  - merge shows "Wait for all" and no "Strategy:";
  - SSE, WebSocket, gRPC and Browser render no request-bar row (query the bar
    by a `data-node-modal-request-bar` attribute the slice adds);
  - HTTP is unchanged (method select and URL present).
- `components/NodeModal.keyboard.test.tsx`, `NodeModal.snapshot.test.tsx`,
  `NodeModal.test.ts`, `node-modal/MergeConfigPanel.test.tsx` must pass
  (update only text queries that matched "Type:").
- e2e `node-modal.spec.ts` must pass unchanged.

**Screenshots:** the node editor for Assertion, Merge, SSE and HTTP, light and
dark (`round-d-node-editor-<kind>-<theme>.png`), from a temporary block in
`e2e/node-modal.spec.ts` or a scratch spec that is deleted before handoff.

**Acceptance:**

- the shot 09 scenario (a new Assertion node) reads "Assertion" twice: the
  name input and the title badge. No "Type:" anywhere;
- SSE/WebSocket/gRPC/Browser have the tabs row directly under the title bar;
- the merge badge matches the Strategy tab's selected option name.

### 6.5 Slice P: remove the Settings tab; "Move to project…" on the canvas

**Files:**

- delete `components/WorkflowSettingsPanel.tsx` and
  `components/__tests__/WorkflowSettingsPanel.test.tsx`;
- `layout/WorkspaceCanvasPane.tsx`: drop the `settings` tab and body; the
  comment at `:18-19` says "three tabs", so make it "the tabs";
- `layout/__tests__/Workspace.test.tsx`: drop the mock at `:12`;
- `components/AddNodesPanel.tsx:38`: tooltip "Show side panel (Variables,
  Functions)";
- `components/molecules/Panel.tsx:14`: comment;
- `contexts/WorkflowContext.tsx`, `types/WorkflowState.ts`,
  `types/WorkflowContextValue.ts`, `types/WorkflowAction.ts`,
  `contexts/WorkflowContext.test.tsx`: delete `collections`,
  `isLoadingCollections`, `currentCollectionId`, `currentCollection`,
  `setCurrentCollectionId`, `fetchCollections`, their reducer actions, the
  mount-time `projects.list` fetch and the `collectionVersion` refetch. The
  test's `isLoadingCollections` wait goes. (`refreshCollectionsAndWorkflows`
  was only ever read by `WorkflowSettingsPanel`, which goes whole.);
- new `utils/moveWorkflowToProject.ts` + `utils/moveWorkflowToProject.test.ts`;
- `hooks/useSidebarRowActions.ts:108-138`: call it (keep the sidebar's
  `reportFailure`, `refreshAll`, and `finally` close);
- `components/WorkflowCanvas.tsx`: `showMoveToProject` state, the
  `<MoveToProjectDialog>` beside `LoadRunDialog` (`:2433`), and
  `onMoveToProject` to the toolbar. Nothing else;
- `organisms/CanvasToolbar.tsx`, `CanvasToolbarSecondaryActions.tsx`,
  `CanvasToolbarOverflowMenu.tsx`, `canvasToolbarUtils.ts` (`showOverflow:
  true` per Q1-A), `types/CanvasToolbarProps.ts`,
  `types/CanvasToolbarOverflowMenuProps.ts`,
  `types/CanvasToolbarSecondaryActionsProps.ts`;
- tests `organisms/__tests__/CanvasToolbar.test.tsx`,
  `organisms/CanvasToolbar.test.ts` (the `showOverflow` tier assertions);
- `constants/tutorials/organize.ts:136`: "Open a workflow, open the ⋯ menu on
  the canvas toolbar and choose Move to project…. Pick a project, or No project
  to take it out of one, and click Move." Drop "Save." (the move needs no
  save);
- `docs/features/projects.md:71-…`: same steps;
- if Q2 = A: also `utils/apiweaveClient.ts:840-848`,
  `core/ipc/handlers/projects.ts:209-213`, `core/services/collection_service.ts:108-…`,
  `core/services/__tests__/services.test.ts:173`, `core/mcp/tools.ts:53-56`
  (comment names only `projects.addWorkflow`), `core/mcp/__tests__/mcp.test.ts:250-254`,
  `core/mcp/__tests__/phase6-surface-cleanup.test.ts:39,165-171,274`. Check
  `core/cli/` and `apiweave-context.md` for the name first.

**Tests:**

- `moveWorkflowToProject.test.ts`: calls `attachToCollection` with `null` for
  "No project", updates an open tab, leaves the tab list alone when the
  workflow is not open, and rethrows;
- `CanvasToolbar.test.tsx`: "Move to project…" is a menuitem at every density
  and calls `onMoveToProject`;
- `MoveToProjectDialog` has no unit test and is unchanged; the new e2e below
  covers it from the canvas, and `sidebar-row-actions.spec.ts` from the
  sidebar;
- `layout/__tests__/{Workspace,DesktopSplit}.test.tsx` pass;
- new e2e `e2e/canvas-move-to-project.spec.ts`: open a workflow, ⋯ → "Move to
  project…", pick a project, Move. Assert the `workflows.attachToCollection`
  IPC payload and that the right panel's tabs are exactly Variables and
  Functions. `sidebar-row-actions.spec.ts` must pass (sidebar move still
  works).

**Screenshots:** the ⋯ menu open at `labels` density, the dialog, and the
right panel with two tabs at 280px. Light and dark.

**Acceptance:**

- `grep -rn "WorkflowSettingsPanel\|currentCollection\|isLoadingCollections"
  app/src` prints nothing;
- one dialog (`MoveToProjectDialog`) and one IPC call (`attachToCollection`)
  move a workflow, from both the sidebar and the canvas;
- after a canvas move, reopening the dialog preselects the new project, and so
  does the sidebar's.

### 6.6 Slice A1: the Appearance route

**Files:**

- `constants/appSettingsSections.ts`: the `appearance` entry (§5.3), Canvas
  subtitle;
- `pages/AppSettingsPage.tsx`: the lazy `AppearanceSettingsPanel`;
- new `components/organisms/AppearanceSettingsPanel.tsx` +
  `organisms/__tests__/AppearanceSettingsPanel.test.tsx`;
- `components/organisms/CanvasSettingsPanel.tsx` (drop `:49-69`, the theme
  imports and the `AppContext` theme fields, fix the comment at `:23-29`) and
  `organisms/__tests__/CanvasSettingsPanel.test.tsx` (theme cases move to the
  new test);
- `pages/__tests__/AppSettingsPage.test.tsx`,
  `layout/sidebar/SettingsContent.test.tsx` (the section list);
- `e2e/settings-pages.spec.ts`: a row `["Theme for the whole app",
  "Appearance"]`;
- `e2e/accessibility.spec.ts`: add `appearance: "Appearance"` to
  `SETTINGS_HEADINGS` (`:112-119`) and to the app-settings loop (`:146`);
- `constants/tutorials/app.ts:35`: the App list ("Agents, Appearance, Browser,
  Canvas, …" as the sidebar shows it) and a new step after it: "Choose a
  theme: open Settings → Appearance and pick a theme, or use the theme button
  in the sidebar footer for a quick switch." Add `"theme"`, `"appearance"` to
  `keywords`;
- `DESIGN.md` §2 Themes, first line: "chosen from Settings › Appearance or the
  sidebar footer's theme menu";
- `app/DESIGN_SYSTEM.md`: the `CanvasSettingsPanel` row (if any) and a new
  `AppearanceSettingsPanel` row.

**Tests:**

- `AppearanceSettingsPanel.test.tsx`: choosing "Catppuccin Mocha" calls
  `setThemePreference("catppuccin-mocha")`;
- `CanvasSettingsPanel.test.tsx`: there is no "Theme" control;
- `AppSettingsPage.test.tsx`: `/settings/appearance` renders the heading
  "Appearance";
- `SettingsContent.test.tsx`: Appearance is listed and marked current on its
  page;
- e2e `settings-pages`, `accessibility`, `tutorial` (the footer theme button
  at `tutorial.spec.ts:263` is unchanged).

**Screenshots:** Settings › Appearance and Settings › Canvas, light and dark.

**Acceptance:**

- no existing route is renamed, and `/settings/canvas` still loads;
- the Canvas page has no theme control, and its subtitle has no "Theme";
- the footer `ThemeMenu` and its tests are untouched (`git diff --stat` shows
  no change in `layout/ThemeMenu*`).

### 6.7 Slice A2: the theme gallery

**Files:**

- new `components/molecules/ThemeGallery.tsx` (the `RadioGroup` and tiles) and
  `components/atoms/ThemePreview.tsx` (one scoped preview, `aria-hidden`;
  takes `theme: ThemeId`);
- new `types/ThemeGalleryProps.ts`, `types/ThemePreviewProps.ts`, exported
  from `types/index.ts`; `components/molecules/index.ts` and
  `components/atoms/index.ts` exports;
- `constants/interfaceThemes.ts`: `themeScopeAttributes` (+ a test in
  `constants/interfaceThemes.test.ts`, new if absent);
- `organisms/AppearanceSettingsPanel.tsx` + its test: the gallery replaces the
  `SettingRow`;
- new `styles/__tests__/theme-preview-scope.test.ts` (guard, below);
- `e2e/settings-pages.spec.ts`: a gallery test;
- `DESIGN.md` §2 Themes (one bullet: the gallery's scoping rule);
  `app/DESIGN_SYSTEM.md` (`ThemeGallery`, `ThemePreview` rows).

**Tests:**

- `molecules/ThemeGallery.test.tsx`:
  - one `radiogroup` named "Theme", 8 `radio`s named by `THEME_LABELS`, in
    `THEME_ORDER`;
  - the current one has `aria-checked="true"` and is the only tab stop;
  - ArrowRight selects the next (calls `onChange`), wraps from the last to
    the first; Space selects;
  - the system tile shows "Now Dark" when `darkMode`.
- `atoms/ThemePreview.test.tsx`: `light` sets `data-theme="apiweave"` and no
  interface attribute; `oled` sets `apiweave-dark` + `data-interface-theme="oled"`;
  `system` renders two scoped halves (light and dark).
- `theme-preview-scope.test.ts` (static guard): the source of
  `ThemePreview.tsx` contains no `dark:`, no daisyUI class names (`btn`,
  `badge`, `bg-base-`) and no `shadow-` utility. Every colour utility it uses
  maps to a `--color-*` declared in the `@theme inline` block of `index.css`
  (parse that block). The `ThemeGallery` ring classes use `--aw-primary` on
  the element **outside** the scoped span (assert the scoped span has no ring
  or outline class).
- e2e (`settings-pages.spec.ts`): open Appearance in dark, then for each tile
  read `getComputedStyle` of its preview ground. The light tile's ground equals
  the light `--aw-surface`, Mocha's equals Mocha's, and the dark tile's equals
  dark's: the tiles paint themselves whatever the page theme. Arrow to "Light"
  and assert `<html>` loses `.dark`. Run axe on the page (the `accessibility`
  spec's `scan` helper, or add `appearance` there in A1 and keep it).

**Screenshots:** the gallery with the page in light, dark and Catppuccin Mocha,
and a keyboard-focus shot (`round-d-gallery-<page-theme>.png`,
`round-d-gallery-focus.png`).

**Acceptance:**

- each tile shows its own palette under every page theme;
- the ring is the page's accent, never the tile's;
- it reaches 3:1 against the card in all 7 page themes (checked in the shots
  and in the e2e by computed colour);
- screen readers hear "Theme, radio group … Catppuccin Mocha, radio button,
  checked, 8 of 8" (role/name/state as tested above).

### 6.8 Slice R1: extract the run pieces (no visible change)

The modals keep working on the extracted pieces. Behaviour and markup are
unchanged, so the existing tests must pass untouched.

**Files:**

- new `hooks/useRunHistory.ts` (+ test). It holds the state and calls from
  `HistoryModal.tsx:50-125`: pages, `loadMore`, `refresh`, `deleteRun`,
  `clearHistory`, `exportReport`, `error`, `isLoading`, `nextCursor`;
- new `utils/formatRunTime.ts` (+ test): `formatRunRelativeTime`
  (`HistoryModal.tsx:127-143`) and `formatRunDuration` (`:145-149`);
- new `components/organisms/RunHistoryList.tsx`: the count line, the
  `RowList` + rows, "Load more", the empty/loading states and the
  `ConfirmDialog` for delete/clear. Props: the hook's result, `markedRunId`,
  `markedLabel` ("Linked run" now, "On canvas" in R2), `onSelectRun`,
  `onShowTimeline?`, `onRerunFailed?`;
- new `hooks/useRunRecord.ts` (+ test): `runs.get` with cancel, `loading`,
  `error`, `retry`. No live mode yet;
- new `components/organisms/RunTimeline.tsx`: the body of
  `RunTimelinePanel.tsx:165-325` without the `Modal`. Props `run`, `loading`,
  `error`, `onRetry?`, `nodeLabels?`, `onRowSelect?(nodeId)`. The waterfall
  card becomes the `@container` with the two-line layout under 480px (§5.4).
  The modal is `xl`, wider than 480px, so it keeps the one-line layout;
- types, one per file: `RunHistoryListProps.ts`, `RunTimelineViewProps.ts`,
  `UseRunHistoryResult.ts`, `UseRunRecordResult.ts`; `types/index.ts`;
- `components/HistoryModal.tsx` (Modal + `RunHistoryList` + `useRunHistory`)
  and `components/organisms/RunTimelinePanel.tsx` (Modal + `RunTimeline` +
  `useRunRecord`).

**Tests:** `HistoryModal.test.tsx`, `organisms/__tests__/RunTimelinePanel.test.tsx`
and `__tests__/ImportDialogs.a11y.test.tsx` pass **unchanged**. New
`organisms/__tests__/RunTimeline.test.tsx`:

- `onRowSelect` fires with the node id when a row is selected, and not when
  it is deselected;
- in a 300px container the rows render the two-line layout (assert the
  container classes; jsdom cannot measure);
- retry calls `onRetry`.

**Screenshots:** none (no visible change). Run e2e `node-canvas-visual` (its
history test still opens the modal).

**Acceptance:**

- `git diff --stat` shows only the files above;
- the modals look and behave as before (spot-check the history test's
  evidence shot against the last baseline).

### 6.9 Slice R2: the Runs tab

**Files:**

- new `components/RunsPanel.tsx` + `components/__tests__/RunsPanel.test.tsx`;
- `hooks/useRunHistory.ts` (+ test): the live refetch (§5.4);
- `hooks/useRunRecord.ts` (+ test): the live mode;
- `stores/CanvasStore.ts`, `types/CanvasState.ts`: `pendingRun`,
  `openWorkflowRun`, `clearPendingRun`, `shownRuns`, `setShownRun`,
  `pendingRunsFocus`, `requestRunsFocus`, `clearPendingRunsFocus`. Leave
  `pendingHistory` in place for now; `stores/CanvasStore.test.ts` (new
  cases);
- `layout/WorkspaceCanvasPane.tsx`: the `runs` tab (`{ key: "runs", label:
  "Runs" }`) and body (`lazy(() => import("../RunsPanel"))`); pass
  `onOpenRunsPanel` to `WorkflowCanvas`;
- `types/WorkflowCanvasProps.ts`: `onOpenRunsPanel`;
- `components/WorkflowCanvas.tsx`: read `currentRunId` from
  `useWorkflowPolling` and publish it to `shownRuns`; the `pendingRun`
  effect (open the panel, wait for `isHydrated`, the live guard,
  `loadHistoricalRun`, clear). Nothing else;
- `components/AddNodesPanel.tsx:38`: "Show side panel (Variables, Functions,
  Runs)";
- the node-label source: `RunsPanel` builds `nodeLabels` from the tab's
  `draft ?? workflow` nodes (`TabStore`).

**Tests:**

- `RunsPanel.test.tsx` (mock `apiweave.runs`):
  - the list renders with the accessible name "Run history";
  - selecting a row calls `openWorkflowRun` and shows the run view with its
    `FigureStrip`;
  - "All runs" returns and focuses that row;
  - a waterfall row click calls `focusNode` once;
  - the shown run carries "On canvas";
  - the view follows the live run it is already showing (the next data-driven
    iteration); it stays on a past run when a new live run starts, with the
    notice; in the list view it does not switch;
  - error, then Retry;
  - empty state;
  - the tab body is a `section` named "Runs", and every control is reachable by
    role and name. The axe scan is in the e2e below (the repo has
    `@axe-core/playwright`, no unit-level axe).
- `useRunHistory.test.ts`: a matching `onRunStarted` refetches, another
  workflow's does not; a phase change refetches.
- `useRunRecord.test.ts`: a running run subscribes and refetches on a terminal
  `node.status`; requests are coalesced; it unsubscribes after `run.finished`.
- `WorkflowCanvas.invariants.test.ts`, `useWorkflowPolling.test.tsx`,
  `layout/__tests__/{Workspace,DesktopSplit}.test.tsx` pass.
- e2e: new `e2e/runs-panel.spec.ts` (fixtures from `node-canvas-visual`'s
  `installRunnableIpc`):
  - open the Runs tab, select the run; the assertion node shows "1 failed"
    (the outcome is painted);
  - the run view shows "Failed 1";
  - clicking the failed row selects that node on the canvas (`.react-flow__node.selected[data-id=…]`)
    and it is in the viewport;
  - at a 280px panel (drag the sash or set the window so the pane is at
    `minSize`) nothing overflows horizontally
    (`scrollWidth <= clientWidth` on the body);
  - a live run: start a run with the tab open and see the row appear as
    Running, then Failed;
  - an axe scan of the canvas with the Runs tab open (list view and run
    view), with the `accessibility` spec's `scan` helper.

**Screenshots:** the Runs list, the run view, the run view with a selected row
and its node framed on the canvas, and a live run mid-way, at panel 320px and
280px, light and dark. Also the run view with the panel dragged wide (≥480px
body, one-line waterfall).

**Acceptance:**

- selecting a run paints it on the canvas and shows its timeline beside it;
- a row click frames the node;
- the toolbar "Run history" and both modals still work (removed in R3);
- no horizontal scroll at 280px;
- live: the list and the run view update without reopening anything.

### 6.10 Slice R3: re-point every entry; delete both modals

**Files:**

- delete `components/HistoryModal.tsx`, `components/HistoryModal.test.tsx`,
  `components/organisms/RunTimelinePanel.tsx`,
  `organisms/__tests__/RunTimelinePanel.test.tsx`, `types/HistoryModalProps.ts`,
  `types/RunTimelineProps.ts` (and their `types/index.ts` exports);
- `components/__tests__/ImportDialogs.a11y.test.tsx`: drop the "Run history"
  dialog case (`:21,29,39-44`; it checks the dialog's name and close). The
  panel is not a dialog; its names are tested in `RunsPanel.test.tsx` and axe
  runs in `e2e/runs-panel.spec.ts`;
- `components/WorkflowCanvas.tsx`:
  - delete the lazy imports (`:177,185-188`), `showHistory`/`historyRunId`
    (`:458,461`), the `pendingHistory` effect (`:775-783`), `timelineRunId`
    (`:507`), `timelineNodeLabels` (`:1885-1893`), `showHistory` in
    `isEditorOverlayOpen` (`:559`), and the two render blocks
    (`:2438-2456,2469-2479`);
  - re-point `openHistory` (`:1975`) and `onHistory` (`:2210`) to the
    open-Runs action (`onOpenRunsPanel()` + `requestRunsFocus()`);
- `stores/CanvasStore.ts`, `types/CanvasState.ts`: delete `pendingHistory`,
  `openWorkflowHistory`, `clearPendingHistory`; fix the `pendingFocus` comment
  that names `pendingHistory`;
- `components/nodes/CallWorkflowNode.tsx:33-45` and
  `pages/WorkspaceProjectPage.tsx:322-330`: `openWorkflowRun`, and their tests
  (`CallWorkflowNode.test.tsx:17,42,83`, `WorkspaceProjectPage.test.tsx:153,255`);
- `organisms/CanvasToolbarSecondaryActions.tsx:35-43` and
  `CanvasToolbarOverflowMenu.tsx:99-105`: label "Runs". Rename the props
  `onHistory` → `onRuns` and `showHistoryInline` → `showRunsInline` through
  `CanvasToolbar.tsx`, `canvasToolbarUtils.ts` and the props types;
  `CanvasToolbar.test.tsx:156-165` ("names runs and version history as
  different things"), `CanvasToolbar.test.ts:50`;
- `commands/registry.ts:82-88` (title "Show runs", keyword `timeline`),
  `types/CanvasCommandActions.ts` (`openHistory` → `openRuns`),
  `commands/registry.test.ts:17`;
- `e2e/node-canvas-visual.spec.ts:1458-1485`: click "Runs" (or the ⋯ item),
  then the same `list "Run history"` row; drop the Escape that closed the modal;
- tutorials:
  - `constants/tutorials/debugAndObserve.ts:63-66`: "Click Runs in the canvas
    toolbar to open the Runs tab beside the canvas. Select a run to load its
    node results onto the canvas.";
  - `:140-143`: "Open the Runs tab and select a run. Its timeline opens
    beside the canvas.";
  - `:154`: add "and frames that node on the canvas";
  - `:159`: unchanged;
  - keep the "run timeline" wording in `controlFlow.ts:304`, which is still
    true;
- `docs/features/visualization-and-debugging.md:26-27,112`: same rewrite;
- `DESIGN.md` §5 Cards and panels, Tabs bullet ("three labels" is still
  right; name them); `app/DESIGN_SYSTEM.md` (delete the `HistoryModal`/
  `RunTimelinePanel` rows if present; add `RunsPanel`, `RunHistoryList`,
  `RunTimeline`).

**Tests:**

- `grep -rn "HistoryModal\|RunTimelinePanel\|pendingHistory\|openWorkflowHistory\|showHistory\|timelineRunId" app/src app/e2e`
  prints nothing;
- `CallWorkflowNode.test.tsx`: the jump sets `pendingRun`;
- a `WorkflowCanvas` test, or an e2e case in `runs-panel.spec.ts`: a pending
  run opens the panel on Runs and loads the run after hydration, and does not
  load while a live run is on the canvas;
- e2e: `node-canvas-visual` (the rewritten history test), `runs-panel`,
  `tutorial` (lesson copy), `accessibility`, `desktop-smoke`.

**Screenshots:** a Call workflow jump landing on the callee with the Runs tab
open on that run; the project page "open run" landing; the toolbar at the
`labels`, `icons` and `compact` densities showing "Runs". Light and dark.

**Acceptance:**

- every row of §4 is checked off by a test or a screenshot;
- no modal opens for any run surface;
- the reversal is recorded in `07` (done in this brief's commit).

---

## 7. Tests at risk (summary)

| Test | Slice | What happens |
|---|---|---|
| `components/__tests__/WorkflowSettingsPanel.test.tsx` | P | deleted |
| `contexts/WorkflowContext.test.tsx:40-41` | P | wait removed |
| `layout/__tests__/Workspace.test.tsx:12` | P | mock removed |
| `organisms/__tests__/CanvasToolbar.test.tsx`, `organisms/CanvasToolbar.test.ts` | P, R3 | the overflow at every density; labels "Runs" |
| `organisms/__tests__/CanvasSettingsPanel.test.tsx` | A1 | theme cases move |
| `pages/__tests__/AppSettingsPage.test.tsx`, `layout/sidebar/SettingsContent.test.tsx` | A1 | new section |
| `e2e/settings-pages.spec.ts`, `e2e/accessibility.spec.ts` | A1, A2 | new row / page |
| `components/HistoryModal.test.tsx`, `organisms/__tests__/RunTimelinePanel.test.tsx`, `__tests__/ImportDialogs.a11y.test.tsx` | R1 (unchanged), R3 (deleted / trimmed) | |
| `nodes/CallWorkflowNode.test.tsx`, `pages/__tests__/WorkspaceProjectPage.test.tsx`, `commands/registry.test.ts` | R3 | renamed store calls / command |
| `e2e/node-canvas-visual.spec.ts:1458-1485` | R3 | Runs tab instead of the modal |
| `components/NodeModal*.test.*`, `e2e/node-modal.spec.ts` | N | text queries only |
| `core/mcp/__tests__/{mcp,phase6-surface-cleanup}.test.ts`, `core/services/__tests__/services.test.ts` | P (only if Q2 = A) | `projects.removeWorkflow` cases removed |

## 8. Risks

- **Loading before hydration.** The jump (Call workflow, project page) used to
  open a modal; now it paints. `loadHistoricalRun` before `isHydrated` would be
  overwritten by hydration. R2's effect waits for `isHydrated`. Covered by a
  test.
- **A past run over a live run.** `loadHistoricalRun` resets the choreography
  and takes `currentRunIdRef`, while the live stream stays subscribed. The
  modal allowed this today. R2 refuses it while `RunStatusStore` says running
  (Q3-A); the toolbar's Run still replaces a loaded run as before.
- **Three fetchers of one run.** While a run is live, the canvas
  (`useWorkflowPolling`) and the run view (`useRunRecord`) both listen to
  `onRunProgress`. The run view only reads (`runs.get`), coalesced to one
  request in flight. Nothing writes.
- **Panel state is not per tab.** `activePanelTab` is one `useState` in
  `Workspace.tsx:63`. Switching workflow tabs keeps "Runs" selected and the
  body remounts for the new workflow (the `WorkflowProvider` is keyed on the tab
  id). That is acceptable and the same as Variables today.
- **Labels from the saved workflow.** A node renamed in the last 700ms shows
  its old name in the waterfall until autosave lands. The id fallback stays.
- **Toolbar width.** An always-present ⋯ (Q1-A) adds 32px at `labels`
  density. The toolbar steps down by measuring itself (`canvasToolbarUtils.ts`
  `nextToolbarDensity`), so it can only drop to `icons` sooner; nothing
  overflows.
- **Tile scoping depends on `@theme inline`.** If a colour ever moves to a
  plain `@theme` block, tiles would paint the page's colour. The A2 guard test
  parses the inline block and fails first.
- **A theme tile reads a token an interface block does not declare.** The
  tile then gets the dark block's value on the same element, which is the
  right fallback (every theme is layered over dark). It is never the page's
  value, so it cannot show the wrong theme.
- **Docs edits outside this brief.** P, A1 and R3 edit user docs
  (`docs/features/*.md`) and tutorials. The tutorials' forbidden-word list and
  `contentExamples.test.ts` run in `npm test`.

## 9. Not in this round

- Node → timeline row (click a failed node, land on its row). The store bridge
  makes it a small follow-up; the owner did not ask for it.
- Status filters on the run list (`runs.history` supports `status`). No
  filter exists today, so none is dropped.
- Unifying `projects.addWorkflow` (sidebar "Assign", project page "Assign
  existing…") onto `attachToCollection`. That is a different control; decision 4
  covers the move action.
- Workflow description and tags editors (survey Q4-C).

## 10. Questions, resolved (2026-12-03)

All five are resolved as recommended (**A**): the owner answered Q1, Q3, Q4
and Q5; Q2 follows AGENTS.md's rule to remove obsolete paths. Slices build to
these answers:

- **Q1:** the canvas ⋯ menu renders at every density; at `labels` it holds
  only "Move to project…".
- **Q2:** remove `projects.removeWorkflow` (handler, client,
  `CollectionService.removeWorkflow`, tests); keep `attachToCollection` and
  `projects.addWorkflow`.
- **Q3:** selecting a past run during a live run shows it in the Runs tab
  only; the canvas keeps the live run, with an info notice.
- **Q4:** drill-in layout: the list, then the run view with an "All runs"
  back button.
- **Q5:** a Call workflow or project-page jump loads the run onto the
  callee's canvas once it has hydrated, with its run view open.

The table keeps the options as asked.

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | The canvas ⋯ menu does not exist at the widest toolbar density (`canvasToolbarUtils.ts`, `showOverflow: density !== "labels"`). Where does "Move to project…" go there? | **A.** Render ⋯ at every density; at `labels` it holds only "Move to project…". **B.** An inline toolbar button at `labels`. **C.** Command palette only at `labels` | **A**: one home at every width, as decided, for 32px |
| Q2 | Decision 4 names `workflows.attachToCollection` for removal, but it is the path we keep (sidebar dialog; MCP tool `workflows_attachToCollection`, `tools.ts:183`; agent prompt `prompts.ts:173`). The path that loses its last caller is `projects.removeWorkflow` (IPC handler, client, service method; already not on MCP). Remove it? | **A.** Remove `projects.removeWorkflow` (handler, client, `CollectionService.removeWorkflow`, tests); keep `attachToCollection` and `projects.addWorkflow` (still used). **B.** Keep the handler | **A**: AGENTS.md says to remove obsolete paths, and nothing calls it |
| Q3 | Selecting a past run while this workflow's run is live (also a Call workflow jump into a workflow that is running). Today the modal loads it and interrupts the narration. | **A.** Show it in the Runs tab only; the canvas keeps the live run, with an info notice. **B.** Rows other than the live run are not selectable until it ends. **C.** Load it anyway (today's behaviour) | **A**: reading the record never costs the live run |
| Q4 | Runs tab layout at 280–320px | **A.** Drill-in: the list, then the run view with "All runs" back. **B.** Stacked: the list on top and the selected run's timeline under it, in one scroll | **A**: keeps one scroll region and gives the waterfall the whole width; with B a 20-row list pushes the timeline off screen |
| Q5 | A Call workflow / project page jump used to open the list with the run highlighted. With "select = load", should the jump also load that run onto the callee's canvas? | **A.** Yes: the callee opens with that run painted and its run view open. **B.** Open the list with the run marked; the user selects it | **A**: the jump exists to show that run; B leaves an extra click and a canvas showing some other run |

### Follow-up decisions (2026-12-04, final polish)

- **A rerun started from the run view's own button switches the view to it.**
  "Rerun failed branches" in the run view makes the view follow the run it
  starts, including to its finish, exactly as it follows a live run it is
  already showing. The button's rerun request carries `openRerun`; once the
  canvas has started the rerun it hands the new run's id back through
  `openWorkflowRun`, the same jump a row select uses. Matching by id means no
  other run (an agent's, another window's) can be taken for the rerun, and a
  refused rerun (input check, save, invalid graph, `runs.create` error) opens
  nothing, so the view stays on the failed run. A run started anywhere else
  (the toolbar, a list row's Rerun, agents, a data-driven iteration) keeps the
  rule above.
- **The run view stays put when a live run starts.** It follows `shownRuns`
  only while it is already showing the live run (so a data-driven run's next
  iteration keeps following). A new live run does not take over a past run's
  view; the canvas follows the live run and its Q3-A notice says so. A jump
  also waits for the canvas's mount-time `runs.getLatest` check before loading
  the requested record, so a jump into a running workflow keeps the requested
  view instead of painting it and being overwritten.
- **A live run with no node results yet says "Waiting for the first node to
  finish…"** — neutral copy, no spinner, no accent. A finished run with no
  results keeps the "No execution data" empty state.
- **A dialog with no `initialFocus` (`Modal`, `SlidePanel`) focuses its own
  panel** (`tabIndex={-1}`, no focus ring) a frame after opening, and only
  when focus is not already inside it, so a field with `autoFocus` keeps it.
  `WorkflowJsonEditor` needs no fallback: it focuses its text area on mount
  and unmounts on close, so it is never reopened mid-close.
