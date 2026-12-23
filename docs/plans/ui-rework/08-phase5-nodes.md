# Phase 5 — the node layer: design brief

> **Status:** implemented; Phase 5 complete, owner sign-off 2026-12-02,
> pushed as `fb1e0662..a550cb05`; the assertion-results follow-up (§9.6b) is
> done. Written 2026-12-02 against `Kaysharp42/UI-rework` at
> `fb1e0662` (end of Phase 4); the audit below describes that starting point.
> **Inputs:** [`../ui-rework-plan.md`](../ui-rework-plan.md) §3–§6,
> `DESIGN.md` (§4 materials, §5 Nodes and Connections, §7 The Living Run),
> `app/DESIGN_SYSTEM.md`, [`06-core-feature-impact.md`](06-core-feature-impact.md)
> §2.6, §2.10, §2.12, §3, [`02-app-shell-and-components.md`](02-app-shell-and-components.md)
> §3.13–§3.17, [`07-phase4-pages.md`](07-phase4-pages.md) (structure and
> slice process).
> **Clean-room:** OpenMouse is AGPL-3.0. This brief describes materials in our
> own words and names only our own components and tokens. No OpenMouse
> checkout was found on this machine; nothing here was read from its source.
> Implementers never copy OpenMouse code, CSS or assets.

Phase 5 brings the materials of Phases 2–4 (lit plates, wells, keys, one
float, the quiet type scale) onto the canvas nodes, their handles and edges,
and the fixtures that sit on the canvas. §1 records how every node and canvas
element looks today, with `file:line` evidence. §2 sets the rules, §3–§4 the
shared primitives, §5–§7 the target per node, per state and per canvas piece.
§8 covers performance and the visual baselines. §9 splits the work into
slices, and §10 lists what the owner has to decide.

**Screenshots** of the current canvas (1440×900, mocked IPC, a 15-node graph
with every node type, a frame and a note; minimap on) were taken with a private
harness at
`/tmp/claude-1000/-home-ahmed-orca-workspaces-apiweave-ui-rew/de592cc6-451a-4ef1-89bd-80e8c9609478/scratchpad/phase5-brief/shoot.mjs`
into
`/tmp/claude-1000/-home-ahmed-orca-workspaces-apiweave-ui-rew/de592cc6-451a-4ef1-89bd-80e8c9609478/scratchpad/phase5-brief/shots/`
in light, dark and Catppuccin Mocha. They are not part of the repo and live in
a scratch folder that may be cleared. The status bar reads "Running…" after the
run ends in some shots: the harness never answers `runs.get`, so the run store
is not told the run finished. That is a mock artefact, not a canvas bug.

### Owner decisions this brief follows

- **Phase 5 happens** (owner, 2026-12-01): the materials go onto the nodes.
- **No accent on the canvas** (plan §3 decision 8, invariant 8): selection,
  focus, handles and the connection line use `--aw-select`; green means passed.
- **Save model unchanged** (invariant 7): nothing here adds a save path. Every
  in-node edit still goes through `useNodeConfigPatch` / `updateNodeData` and
  the 700ms autosave.
- **Phase 5 owns its visual baselines** (plan §6 Phase 5).
- **The default theme stays `system`**; all seven themes must hold.

Everything else with a visible effect is in §10 with a recommendation. The
slices in §9 are written to the recommended answers; where an answer would
change a slice, the slice says so.

---

## 1. Audit: the canvas today

### 1.1 Inventory

**13 node types** are registered (`WorkflowCanvas.tsx:196-214`, each wrapped
in `withNodeBoundary`), plus the boundary's own failure tile:

| Type key | Component | Shell | Kind hue today (`tileHue`) | Handles |
|---|---|---|---|---|
| `start` | `nodes/StartNode.tsx` → `atoms/flow/TerminalNode.tsx` | `BaseNode` | `--aw-status-success` (`TerminalNode.tsx:16`) | right |
| `end` | `nodes/EndNode.tsx` → `TerminalNode` | `BaseNode` | `--aw-text-secondary` (`TerminalNode.tsx:27`) | left |
| `http-request` | `nodes/HTTPRequestNode.tsx` | `BaseNode` | `--aw-method-<method>` (`:407`) | left, right |
| `assertion` | `nodes/AssertionNode.tsx` | `BaseNode` | `--aw-status-info` (`:367`) | left, pass, fail |
| `delay` | `nodes/DelayNode.tsx` | `BaseNode` | `--aw-status-warning` (`:32`) | left, right |
| `merge` | `nodes/MergeNode.tsx` | `BaseNode` | `--aw-branch-edge` (`:125`) | left, right |
| `workflow` | `nodes/CallWorkflowNode.tsx` | `BaseNode` | `--aw-status-info` (`:367`) | left, right |
| `browser` | `nodes/BrowserNode.tsx` + `BrowserNodeBody.tsx` | `BaseNode` | `--aw-method-head` (`:58`) | left, right |
| `grpc` | `nodes/GrpcNode.tsx` | `BaseNode` | `--aw-status-info` (`:43`) | left, right or ready+complete |
| `sse` | `nodes/SseNode.tsx` | `BaseNode` | `--aw-status-info` (`:21`) | left, ready, complete |
| `websocket` | `nodes/WebsocketNode.tsx` | `BaseNode` | `--aw-status-info` (`:21`) | left, ready, complete |
| `note` | `nodes/NoteNode.tsx` | own `<article>` | warning-tinted paper | none |
| `group` | `nodes/GroupNode.tsx` | own `.aw-group` CSS | user tint (`constants/GroupTints.ts`) | none |
| (failure) | `atoms/flow/NodeBoundary.tsx` `NodeFailure` | own | error edge | none |

**11 shared node pieces** in `components/atoms/flow/`: `BaseNode`,
`NodeHandle`, `NodeRunStrip`, `NodeField`, `NodeSelectField`,
`nodeControlClasses`, `OpenNodeEditorButton`, `ScrollableNodeTextArea`,
`StreamOutputHandle`, `TerminalNode`, `NodeBoundary`. Around them:
`CustomEdge.tsx`, `RunMiniMap.tsx`, `styles/node-motion.css`, the canvas block
of `index.css` (`:441-811`, groups `:838-975`), the node tokens in
`styles/base.css` (`:177-238` light, `:350-372` dark), and five components
outside `atoms/flow/` that render inside nodes: `molecules/ExtractorForm`,
`components/FileUploadSection`, `molecules/BeautifyButton` (HTTP; all three
also render in `HTTPRequestConfigPanel`, and `BeautifyButton` also in
`WorkflowJsonEditor`), `components/AssertionEditor` (assertion node only),
`molecules/BrowserScreenshot` (browser node and `BrowserOutputPanel`). The
canvas fixtures — `CanvasToolbar`, `AddNodesPanel`, `RunFollowPill`,
`EmptyCanvasHint`, ReactFlow `Controls`, `Background`, the minimap — sit on
the canvas but are chrome.

`nodes/index.ts` is a barrel nobody imports (`WorkflowCanvas.tsx:37-49`
imports every node file directly; it also lacks `SseNode`). Dead code: Slice C
deletes it.

### 1.2 The shell (`BaseNode`) as it is

`atoms/flow/BaseNode.tsx`:

- **Slab** (`:333-349`): `rounded-node` (14px), a 1px `border`,
  `shadow-node-raised` and `bg-surface-raised`; `min-w-[180px] max-w-node`,
  `overflow-hidden`.
  `shadow-node-raised` is an inset top highlight plus a drop: light
  `0 4px 12px -6px` (`base.css:200-201`), dark `0 8px 24px -12px` at 80% shade
  (`base.css:357-358`). Every node carries a blurred drop at rest (12px blur in
  light, 24px in dark).
- **Kind cap** (`:221-227`, `:342`): `border-t-[3px]` in the kind hue, set inline
  as `borderTopColor`. Pinned by `node-chrome.test.tsx:20-31`.
- **Icon tile** (`:359-370`): 28px, `rounded-node-tile` (8px), 12% wash of the
  kind hue with the glyph in the hue.
- **Header** (`:350-435`): tile · title (15px/600, −0.01em) · type chip ·
  status affordance · ⋯ (`IconButton xs ghost`) · chevron (a hand-rolled
  `<button>` with its own focus classes, `:419-433`). A hairline under the
  header whenever there is a body (`:354`).
- **Base font size** is an inline `fontSize: "12px"` on the slab (`:222`),
  outside the type scale and invisible to the ESLint rule.
- **Status matrix** (`:54-151`): border colour, glow layer, glyph, aria label,
  socket colour, and, in light only, a 6% status wash on the body for running,
  success, error and warning (`:83`, `:101`, `:117`, `:132`; dark stays
  neutral via `dark:bg-surface-dark-raised`).
- **Idle glyph**: a hollow `Circle` in muted ink on every idle node (`:60-64`).
- **Skipped**: hairline border, `Minus` glyph, a mono "skipped" line (`:243-247`).
- **Selection**: `shadow-glow-select` on the wrapper (`:306-311`) — a 2px ring of
  `--aw-select` at 60% (`base.css:219-220`), composing with the glow layer.
- **Glow layer** (`:313-331`): a separate absolutely-positioned div, keyed on
  status, opacity-animated (breathe for running, settle for success, static for
  error and warning). None when idle or skipped (`data-node-glow`, guarded by
  `BaseNode.test.tsx:73-84` and the e2e spec).
- `dark:` utilities: 16.

`atoms/flow/NodeRunStrip.tsx`: activity/result line in mono (`:12-28`), a 2px
rail on `bg-surface-overlay` (`:45`), metrics at 11px tabular in node-muted
ink with `·` separators and an em dash for a missing value (`:97-119`). Once a
node has finished, the line falls back to the **activity** line when there is
no result summary (`:85`), so a finished node can still read "calling
OrderService/Watch", "listening price" or "checking 2 assertions" — present
tense after the fact (`light-15-closeup-finished.png`: Watch orders, Price
feed, Token issued).

### 1.3 Findings

Each becomes a rule in §2 or a change in §5–§7.

1. **Status hues are used as identity at rest.** The kind cap and tile take
   their hue from status and method tokens, and the method family *is* the
   status family (`DESIGN.md` §2 "HTTP Method Colors"). So on an idle canvas:
   - a `GET` node has a green cap and tile (`--aw-method-get` = success green)
     — it reads as passed before anything ran;
   - a `DELETE` node has a red cap (`--aw-method-delete` = error red) — it
     reads as failed;
   - a `PUT` node and every delay node are amber — they read as warning, and
     amber is next to running yellow;
   - Start's tile is success green (`TerminalNode.tsx:16`);
   - assertion, gRPC, SSE, WebSocket and call-workflow nodes are info blue.

   This contradicts `DESIGN.md` §7 rule 4 ("Green is an outcome") and rule 1
   ("Light means life": saturation belongs to nodes that run), and the
   Status-Only Saturation Rule's intent. It also collides with run state: a
   running GET node is an amber border under a green cap
   (`dark-13-closeup-mixed.png`, Get cart). `DESIGN.md` §5 Nodes ("Kind colour
   is drawn twice: a 12% tint on the icon tile and a 3px cap") and §7
   disagree; this brief recommends §7 wins (§10 Q1).
   Evidence: `dark-03-zoomed-idle.png`, `light-03-zoomed-idle.png`,
   `catppuccin-mocha-03-zoomed-idle.png` (Get cart green, Retry cart red,
   Backoff amber, Start green, all idle).
2. **Status hues as decoration inside nodes.**
   - Type chips: gRPC/SSE/WS in info blue (`GrpcNode.tsx:49`, `SseNode.tsx:27`,
     `WebsocketNode.tsx:26`), "WEB" in method-head teal (`BrowserNode.tsx:72`),
     the delay chip amber (`DelayNode.tsx:19`), the merge chip violet
     (`MergeNode.tsx:79`), the call-workflow mapping chip info
     (`CallWorkflowNode.tsx:190`).
   - HTTP expanded body: "1 extractor" chip in success green
     (`HTTPRequestNode.tsx:525`), extractor names in green and paths in info
     blue (`:616`, `:622`), the method `<select>` washed in the method hue
     (`:96-104`, `:497`).
   - Assertion expanded body: every assertion path in success green
     (`AssertionNode.tsx:453`), the edit button in a warning wash and the
     delete button in an error wash (`:484`, `:492`), the help box in an info
     wash (`:509-538`). Evidence: `light-07-expanded-assertion.png`.
   - Merge: `prev[0]` codes in branch violet (`MergeNode.tsx:29`, `:51`, `:263`,
     `:267`), a green check and blue square on the result box (`:202`, `:211`).
3. **The note is a different design language.** `NoteNode.tsx`: a tilted
   (`rotate-[0.35deg]`, `:26`) amber-tinted sheet (warning hue at 13% over the
   panel, `:24`), a strip of tape, a pin badge and a folded corner (`:29-42`),
   ruled lines (`:52-56`), an uppercase tracked mono eyebrow "ANNOTATION"
   (`:46`, `tracking-[0.16em]`), a bold title (`:58`), the body in mono
   (`:65-72`), and a stock `rounded-[3px]` (`:24`). Warning hue as decoration,
   uppercase and positive tracking (Quiet Case Rule), skeuomorphism.
   Evidence: `light-09-note-selected.png`, `dark-13-closeup-mixed.png`.
4. **`StreamOutputHandle`'s label is uppercase and tracked**
   (`StreamOutputHandle.tsx:16`) and only the `complete` socket is labelled; the
   `ready` socket (the node's main right handle, `:26`) has no label at all.
5. **Inline fields are bordered raised boxes, not wells.**
   `nodeControlClasses.ts:35-36` paints `border border-border bg-surface-raised`;
   `ScrollableNodeTextArea.tsx:43`, `DelayNode.tsx:54`,
   `HTTPRequestNode.tsx:363`, `:512`, `MergeNode.tsx:182` hand-roll the same. The
   chrome field is a well (`atoms/fieldClasses.ts:16-20`). Evidence:
   `dark-06-expanded-login.png`.
6. **`ScrollableNodeTextArea`'s focus** (plan §6 follow-up): the textarea is
   `outline-hidden` (`:48`) and the ring is on the wrapper with
   `focus-within:` (`:43`), so it is not a keyboard-only (`:focus-visible`)
   ring: it shows on mouse focus too, and nothing tests it.
7. **Hand-rolled controls where an atom exists.** The chevron in `BaseNode`
   (`:419-433`); "Add Assertion" (`AssertionNode.tsx:256-263`, a raw button
   filled with `bg-primary dark:bg-primary-light`); edit/delete assertion
   (`:478-496`); the response-body buttons (`HTTPRequestNode.tsx:334-359`, stock
   `rounded-sm`); the edge delete chip (`CustomEdge.tsx:336-344`); the
   NodeFailure retry (`NodeBoundary.tsx:53-63`). Links drawn as accent text
   buttons: `OpenNodeEditorButton.tsx:34`, `CallWorkflowNode.tsx:102`, `:163`.
8. **A fake control.** Merge's strategy is a `<select>` with a no-op
   `onChange` and `aria-readonly` (`MergeNode.tsx:177-188`), plus a "Change
   strategy" button that opens the modal. A screen reader announces an
   editable combobox that ignores input.
9. **The schema-warning popover is a node-coloured box, not a float.**
   `HTTPRequestNode.tsx:201-246`: `shadow-node`, a warning border,
   `bg-surface-raised`, `rounded-node-ctl`. Everything else that floats is
   `bg-surface-float shadow-float` (DESIGN.md §4).
10. **Copy case.** Title Case labels inside nodes: "Query Params", "Path
    Variables", "Timeout (seconds)" is fine, "Merge Strategy", "Wait for All
    (AND)", "Merged Branches:", "Conditions Passed:", "Strategy Warning:",
    "Branch → Variable Mapping:", "Assert On", "Expected Value", "Expected
    Count", "Add Assertion", "Swagger Warning", "Check API". Pinned by tests:
    `NoteNode.test.tsx:37` ("Annotation"); "Add Assertion" in
    `node-modal/HTTPRequestConfigPanel.test.tsx:166` is the **modal's** button,
    not the node's — leave it. The Merge labels ("Wait for All", "Wait for
    Any", "First Completes") are **done in L9**: the editor now reads "Wait for
    all", "Wait for any" and "First completes", with the stored strategy values
    (`all`, `any`, `first`) unchanged. The rest of this list remains open.
11. **Edges at rest nearly disappear.** `CustomEdge` paints idle edges inline
    as `var(--aw-border)` (`:106`, `:255`): the tint at 11% in dark, 13% in light.
    Inline wins over `.dark .react-flow__edge-path` (`index.css:499-501`, a
    70%-muted stroke that never paints on a custom edge). At fit-view zoom the
    graph's wiring is close to invisible (`dark-01-full-idle.png`,
    `catppuccin-mocha-03-zoomed-idle.png`). WCAG 1.4.11 asks 3:1 for graphics
    needed to understand the content; connections are.
12. **Minimap colours never paint (bug).** `RunMiniMap.tsx:217-230` passes
    `fill`/`stroke` as SVG presentation attributes. ReactFlow's stylesheet sets
    `.react-flow__minimap-node { fill: var(--xy-minimap-node-background-color…) }`
    (`node_modules/@xyflow/react/dist/style.css:375-388`), and any CSS rule
    beats a presentation attribute. Measured in the browser (re-checked in
    review): every minimap node computes `fill: rgb(226, 226, 226)` and
    `stroke-width: 2px` in light, dark and Mocha, whatever `getNodeColor` /
    `nodeStrokeWidth` ask for — so the run colours on the minimap
    (`WorkflowCanvas.tsx:1881-1909`) have never shown. Cause confirmed two ways:
    the same `fill="var(--aw-status-error)"` attribute on a rect *without* the
    class paints red, and setting the same value as an inline `style.fill` on a
    minimap rect paints it. Evidence: `dark-16-minimap-finished.png` (a failed
    run, all nodes the same grey), `light-16-minimap-idle.png`. The same applies
    to `maskColor` (`WorkflowCanvas.tsx:2223-2225`): `index.css:571-577` is what
    actually paints the mask (its values happen to equal the prop's).
13. **`getNodeColor` would paint status hues at rest if it worked**:
    `end` red, `assertion` green, `delay` and `note` amber, `start`
    `--aw-primary-light` (`WorkflowCanvas.tsx:1891-1902`) — finding 1 again.
14. **Square plates behind six node types in dark themes (bug).**
    `.dark .react-flow__node` paints `--aw-surface-raised` on every node wrapper
    (`index.css:451-455`); the reset that clears it lists only
    `default/input/output/http-request/assertion/delay/start/end/merge`
    (`:787-811`). So `note`, `grpc`, `sse`, `websocket`, `browser` and `workflow`
    wrappers carry a square `--aw-surface-raised` plate behind the rounded slab
    in every dark-family theme (measured: computed `background-color` on
    `.react-flow__node-grpc` etc. is `rgb(20, 22, 24)` in dark,
    `rgb(24, 24, 37)` in Mocha; transparent in light; `group` has its own
    reset at `:850-855`). Visible as square corners behind the slab and an
    opaque box over the dot grid (`sheet-dark-streams.png`, right panel).
15. **Canvas ground is `--aw-surface`, not `--aw-surface-sunken`, in dark
    themes.** The canvas root already paints `bg-surface-sunken`
    (`WorkflowCanvas.tsx:2082`) and the ReactFlow root carries `bg-transparent`
    (`:2092`), but `.dark .react-flow { background-color: var(--aw-surface) }`
    (`index.css:446-448`) out-specifies that utility and paints the page
    colour over it. Light is unaffected (sunken = surface there). The change
    is not small everywhere: dark `#0c0d0f` → `#08090a`, Mono `13 13 14` →
    `9 9 10`, OLED none, but the Catppuccin themes drop a full step (Mocha
    `30 30 46` → `17 17 27`, Macchiato `36 39 58` → `24 25 38`, Frappé
    `48 52 70` → `35 38 52`). In the Catppuccin themes `--aw-surface-raised`
    (mantle) is *darker* than `--aw-surface` (base), so today their nodes sit
    darker than the ground; on sunken (crust) they become lighter than it.
16. **Canvas fixtures still wear pre-rework chrome.** `CanvasToolbar.tsx:124`
    (`rounded-xs … border … shadow-node` + `dark:`), `RunFollowPill.tsx:22`
    (same), `AddNodesPanel.tsx:42`, `:56`, `:74` (the stack buttons and the
    palette popover: `rounded-xs`, borders, `shadow-node`, `dark:`; the "+" is the
    accent filled, so in dark a green button sits on the canvas next to a green
    Run — two primaries, and the only green on an idle canvas besides GET caps).
    ReactFlow Controls and the minimap frame: 3px radius, hairline border,
    raised plate (`index.css:532-569`, `WorkflowCanvas.tsx:243-250`). Evidence:
    `dark-17-controls.png`, `dark-01-full-idle.png`.
17. **Light keeps a green wash on every passed node.** The 6% body wash
    (`BaseNode.tsx:101`) and a 40% green border stay after the glow settles, so a
    finished light canvas is tinted green node by node
    (`light-15-closeup-finished.png`). Dark settles to a green hairline and a
    check. "On a finished canvas the only lit thing is what went wrong"
    (DESIGN.md §7) holds in dark only.
18. **The idle glyph is noise at rest.** A hollow circle on every idle node
    (`BaseNode.tsx:60-64`) tells the reader nothing the absence of a glyph
    would not, and repeats 15 times on this graph (`dark-03-zoomed-idle.png`).
19. **Header actions are always visible.** ⋯ and the chevron sit on every node
    at rest (`BaseNode.tsx:385-433`). Phase 4 put row actions behind
    hover/focus (`ListRow`), which the canvas never got.
20. **Frames and notes don't share a language.** Frames are a dashed tint box
    with a full-pill name (`index.css:863-904`) and a swatch strip of six hues,
    three of which are status hues (`GROUP_TINTS`: green = success, amber =
    warning, rose = error). The `NodeResizer` handles take the tint
    (`GroupNode.tsx:49-57`; its line is already transparent, `:56`) instead of
    the selection ink.
    Evidence: `catppuccin-mocha-08-group-selected.png`.
21. **Radii outside the four-value scale.** Node family: tile 8, control 8,
    chip 6 (`base.css:192-196`); chrome: 3/6/10/14. Plus stock `rounded-sm`
    (`HTTPRequestNode.tsx:338`, `:351`), `rounded-[3px]` (`NoteNode.tsx:24`),
    `rounded-xs` on the fixtures (finding 16), and `--aw-radius-node, 8px`
    fallback in `.aw-group` (`index.css:867`).
22. **Stale comment.** `NodeHandle.tsx:7-9` still says "The teal accent means
    you can touch this"; the handle draws the selection ink.

### 1.4 Counts

`dark:` occurrences (not lines) per file, uppercase/positive tracking, stock or
arbitrary radii, status/method utilities:

| File | `dark:` | upper/track | stock radius | status/method refs |
|---|---|---|---|---|
| `nodes/HTTPRequestNode.tsx` | 27 | — | 2 | 20 / 21 |
| `nodes/MergeNode.tsx` | 20 | — | — | 6 (+8 `--aw-branch-edge`) / — |
| `atoms/flow/BaseNode.tsx` | 16 | — | — | 16 / 1 |
| `nodes/AssertionNode.tsx` | 13 | — | — | 25 / — |
| `atoms/flow/NodeBoundary.tsx` | 6 | — | — | 2 / — |
| `nodes/CallWorkflowNode.tsx` | 4 | — | — | 7 / — |
| `nodes/DelayNode.tsx` | 4 | — | — | 3 / — |
| `atoms/flow/nodeControlClasses.ts` | 4 | — | — | 5 / — |
| `nodes/BrowserNodeBody.tsx` | 3 | — | — | 2 / — |
| `atoms/flow/NodeRunStrip.tsx` | 3 | — | — | 1 / — |
| `atoms/flow/ScrollableNodeTextArea.tsx` | 3 | — | — | — |
| `atoms/flow/TerminalNode.tsx` | 3 | — | — | 1 / — |
| `CustomEdge.tsx` | 3 | — | — | 7 / — |
| `nodes/NoteNode.tsx` | 2 | 1 / 1 | 1 | 10 / — |
| `atoms/flow/StreamOutputHandle.tsx` | 1 | 1 / 1 | — | — |
| `nodes/{Browser,Grpc,Sse,Websocket}Node.tsx` | 0 | — | — | 0–3 each |
| **nodes + flow + edge** | **112** | 2 / 2 | 3 | |
| `AssertionEditor.tsx` (node only) | 11 | — | 4 | |
| `molecules/BrowserScreenshot.tsx` (node + modal) | 8 | — | 4 | |
| `molecules/ExtractorForm.tsx` (node + modal) | 7 | — | 3 | |
| `organisms/CanvasToolbar.tsx` / `molecules/RunFollowPill.tsx` / `AddNodesPanel.tsx` / `atoms/EmptyCanvasHint.tsx` | 2 / 5 / 6 / 4 | — | `rounded-xs` (1 / 1 / 3 / —) | |

All 112 node-layer `dark:` occurrences are duplicates in the sense of
`07-phase4-pages.md` §1.14 except the status-matrix surfaces
(`dark:bg-surface-dark-raised` *undoing* the light wash), which §5.1 removes by
design rather than by sweep.

### 1.5 Screenshot index

All under
`/tmp/claude-1000/-home-ahmed-orca-workspaces-apiweave-ui-rew/de592cc6-451a-4ef1-89bd-80e8c9609478/scratchpad/phase5-brief/shots/`,
each in `light-`, `dark-` and `catppuccin-mocha-` variants:

| File (suffix) | Shows |
|---|---|
| `01-full-idle.png` | whole window, idle, minimap on |
| `03-zoomed-idle.png` | idle canvas at ~100%: kind caps (finding 1), faint edges (11) |
| `04-hover-login.png`, `05-selected-login.png` | handles on approach; selection ring |
| `06-expanded-login.png`, `07-expanded-assertion.png` | expanded bodies (findings 2, 5, 7) |
| `08-group-selected.png`, `09-note-selected.png` | frame with swatches and resizer; note |
| `10-full-running.png`, `11-full-mixed.png`, `12-canvas-mixed.png`, `13-closeup-mixed.png` | a run in flight: running, passed, failed, skipped together |
| `14-full-finished.png`, `15-closeup-finished.png` | the run finished: success settled, failure holds |
| `16-minimap-idle.png`, `16-minimap-finished.png` | minimap at 3× (finding 12) |
| `17-controls.png` | ReactFlow controls at 3× (finding 16) |
| `node-<id>.png` | each node close up at ~100% |

Contact sheets: `sheet-hover-select.png` (hover vs selected, three themes, 2×),
`sheet-dark-streams.png` (gRPC/SSE/browser in dark, with the square wrapper
plate behind the browser node, finding 14), `sheet-light-misc.png`.

---

## 2. Rules for the canvas

`DESIGN.md` §7 governs. These rules make it concrete; apply them to every file
a slice touches. **Five of them contradict `DESIGN.md` as written today** and
are proposed rule changes, not readings of it: no kind colour (§5 Nodes, Q1),
no idle glyph (Q2), lit slab without the soft drop (§4 Node Layer Vocabulary,
Q4), a 3:1 idle edge instead of a hairline (§5 Connections, Q6), and the node
radius values (§5 Radius, Q9). Each lands only with the owner's answer, and
Slice V edits `DESIGN.md` to match (§9.6).

### 2.1 Materials

- **Node slab = a lit slab.** Opaque `--aw-surface-raised` fill, the
  `--aw-radius-node` (14px) corners, and the **lit edge** as its edge: in
  dark an inset top highlight plus a hairline ring; in light a hairline ring
  plus a small contact shadow. No blurred drop: the slab is on the page (the
  canvas), so by the Binary Elevation Rule it casts no float shadow. This is a
  **value change** of `--aw-shadow-node-raised` (invariant 1: values only),
  composed from the same parts as `--aw-lit` plus at most a `0 1px 2px`
  contact shadow (§10 Q4). The 1px CSS `border` stays, transparent at rest,
  because it is the **state channel** (running/success/error/warning colour
  it) and keeps state changes from moving a pixel. Because that transparent
  border sits outside the padding box and the fill paints under it, the
  hairline ring must be an **outer** ring (`0 0 0 1px …`) in both themes; an
  `inset 0 0 0 1px` ring would draw 1px *inside* the visible edge with a 1px
  rim of fill outside it.
- **No kind cap, neutral icon tile** (§10 Q1). The tile is a 28px **key in a
  well**: `bg-well shadow-inset` tile with the glyph in secondary ink. Kind is
  told by glyph and by words (the title, the rest line's first word, a neutral
  type chip). The canvas at rest has no saturated colour except the assertion
  pass/fail sockets, the user's own frame tints (§2.7), and a warning chip
  that reports a run-blocking problem (browser "needs secret", HTTP schema
  warning).
- **Inline fields are wells.** Every input, textarea and select inside a node
  uses the field material (`bg-well shadow-inset`, no border, ink text, muted
  placeholder, 2px focus outline in `--aw-primary`, which the canvas swaps to
  the selection ink). Node density stays: 12px text, 24–26px controls,
  `--aw-radius-node-ctl`. Invalid = the field error ring
  (`inset-ring-1 inset-ring-status-error`) plus a 12px error line, as in
  `atoms/fieldClasses.ts`.
- **Chips are flat.** A chip on a node (type, count, duration, mapping) is a
  `NodeChip` (§4.2): 11px, `--aw-radius-node-chip`, neutral (tint wash,
  secondary ink) by default. A chip takes a status tone **only** when it
  reports a run outcome (assertion `2/2` after a run, a status code).
- **Read-only code and previews inside a node** (response body, request body
  preview, description text) sit in a well, not a bordered overlay box.
- **Buttons inside nodes are atoms.** `Button size="xs"` / `IconButton
  size="xs"`, secondary or ghost. No primary inside a node (the canvas has no
  accent; a selection-ink filled button reads as "selected", not as "go").
  Destructive icon buttons are `IconButton variant="ghost"` with
  `className="nodrag hover:text-status-error!"` — red on hover only.
  (`IconButton` has no `intent`; its `variant="error"` is red **at rest**, so
  it is not used on the canvas. The `!` is needed because there is no
  class-merging utility in this codebase: two utilities for the same property
  resolve by stylesheet order, not by class order.) Links that open the
  editor are ghost buttons with an icon, not accent text.
- **Every interactive element inside a node carries `nodrag`** (ReactFlow
  starts a node drag on pointer-down anywhere else). When a raw `<button>`,
  `<input>`, `<select>` or `<textarea>` is replaced by an atom, pass `nodrag`
  through `className`; `IconButton`, `Button`, `Input`, `TextArea` all append
  `className`. Don't add `nopan`/`nowheel` where there is none today
  (behaviour is out of scope).
- **Floats on the canvas** (menus, the schema-warning popover, tooltips) are
  the one float material: `bg-surface-float shadow-float rounded-(--aw-radius-lg)`,
  no border.
- **Canvas fixtures** (toolbar, Controls, minimap frame, add-node stack,
  run-follow pill) are floats too: they hover over the canvas and pan with
  nothing. Float material, 10px radius, no border (§10 Q11, Q12).
- **No backdrop blur, no `filter`, no gradients** on the canvas. The dark
  `--aw-btn`/`--aw-key` gradients are allowed only through the existing
  utilities (they are the key material).

### 2.2 Type

- One family per role: **DM Sans** for titles, labels, prose, counts,
  durations, sizes and status codes (`tabular-nums` on every number);
  **JetBrains Mono** for code-like values only (URLs, paths, method names,
  service/method ids, template expressions, JSON).
- Sizes are the scale, nothing else: title `text-heading` (15/600, −0.01em),
  rest/run line `text-xs` (12), metrics and chips `text-2xs` (11), field
  labels `text-xs font-medium`, note body `text-body` (13). The slab's inline
  `fontSize: "12px"` goes; the slab sets `text-xs` as a class.
- **No uppercase, no positive tracking** anywhere on the canvas (the note
  eyebrow and the stream socket label are the two today).
- Sentence case for every label, placeholder and button (§1.3 finding 10).
- **Figures.** A finished node's result line leads with the figure when there
  is one: `200` in DM Sans 600 tabular, then the reason in secondary
  (`OK`); counts and durations likewise (`2 passed`, `1.5s`). Code stays mono
  (`POST https://…`). This is the "DM Sans figures" of the plan: numbers
  first, set in the proportional face with tabular figures.
- Legibility at zoom: the title (15px) and the rest line (12px) must stay
  readable at 75% zoom; at fit-view on a large graph text is decorative and the
  shape, state border and glyph carry the meaning. No per-node zoom
  subscription to hide text (§2.8).

### 2.3 Identity without accent

How a reader tells kinds apart, from far to near:

1. **Shape and sockets**: assertion has two coloured sockets; stream nodes have
   two outputs; start and end have one socket each; notes and frames have none.
2. **Glyph** in the tile (Globe, ListChecks, Clock, GitMerge, Workflow,
   Waypoints, Radio, Cable, MousePointerClick…), in secondary ink.
3. **Words**: the title; the rest line's first word in mono ink weight 500
   (`POST`, `GET`, `OrderService/Watch`, `click`, `waits`); a neutral type chip
   for protocols that the glyph alone does not name (`gRPC`, `SSE`, `WS`,
   `Web`).

The HTTP method keeps its colour **in the chrome** (palette, modal, run
timeline). On the canvas it is a word. If the owner wants a trace of method
hue on the canvas, the fallback (§10 Q1, option B) is the method word alone in
`text-method-*` at 11px — never the cap, the tile or the border.

### 2.4 Run states

One table, applied by `BaseNode` only. Every state is legible from colour,
glyph and copy alone (reduced motion).

| State | Border (1px) | Glow layer | Glyph (16px) | Body | Run strip | Socket out | Edge out |
|---|---|---|---|---|---|---|---|
| idle | transparent (lit edge shows) | none | **none** (§10 Q2) | neutral | none; rest line | neutral | idle stroke |
| running | `--aw-status-running` 70% | `glow-running`, breathe 2.4s opacity .55↔1 | `Loader2` spinning, amber | light: 6% running wash; dark: neutral | activity line + rail (amber) + metrics | amber | armed amber stub, then fill |
| success | `--aw-status-success` 40% | `glow-success`, settles 600ms to 0 | `Check`, green | **neutral in both themes** (§10 Q5) | result line + metrics | green | traversed green 55% |
| error | `--aw-status-error` 70% | `glow-error`, holds | `X`, red | light: 6% error wash; dark: neutral | result line + metrics | red | traversed red |
| warning | `--aw-status-warning` 70% | `glow-warning`, holds | `RotateCw`, amber | light: 6% wash | result line + metrics | amber | traversed amber |
| skipped | transparent | none | `Minus`, node-muted | neutral, title at secondary ink | "skipped" in DM Sans 12 node-muted | neutral | dashed `2 6`, idle stroke |

- **Where the state comes from.** Every node passes `data.executionStatus ??
  "idle"` straight to `BaseNode` (Merge also falls back to `data.status`,
  `MergeNode.tsx:68`); `BaseNode`'s matrix is the only place it becomes
  border/glow/glyph/wash, and `CustomEdge` reads the *source* node's status
  through `presentationFor`. Nothing in Phase 5 adds a second mapping.
- **Precedence with `invalid`** (assertion node, §5.3): run state wins. An
  `invalid` node that is idle or skipped gets the error border (no glow, no
  wash, glyph unchanged); once it is running or has a result, the run state's
  row applies unchanged. Selection is independent of both (wrapper ring).
- **Light washes** come from one new token, `--aw-node-wash` (`6%` in `:root`,
  `0%` in `.dark`), used inside the matrix's existing arbitrary classes
  (`bg-[color-mix(in_srgb,var(--aw-status-running)_var(--aw-node-wash),var(--aw-surface-raised))]`).
  That deletes the four `dark:bg-surface-dark-raised` undos without a new
  selector; success uses plain `bg-surface-raised` (§10 Q5).
- **Running is amber, never an outcome's hue** (`status-hue.test.ts`).
- **Success settles, failure persists.** Unchanged.
- **Motion**: only the glow layer's `opacity`, the spinner's `transform`, the
  rail fill's `transform`, the strip's enter (`opacity` + `transform`), the
  edge reveal (`stroke-dashoffset` transition, once) and the head's
  `offset-distance`. Never `border-color`, `width`, `height` or `box-shadow`
  in a loop (`node-motion.css`). State colour changes cross-fade on
  `--aw-dur-fast` (180ms) with `--aw-ease-standard`; that stays the node
  motion family (invariant 6: don't harmonise it with chrome 120/180/260).
- **Reduced motion**: no spinner rotation, no breathe (glow layer static at
  full opacity), no rail sweep (full muted track), no head. Every rule already
  in `node-motion.css:122-145` stays; nothing new may loop without a
  `motion-reduce:` or `@media` guard.

### 2.5 Selection, focus, hover

- **Selected node**: a 2px ring in `--aw-select` at **full strength** around
  the slab (the wrapper's `box-shadow`, composing with the glow layer, which is
  a separate element). It must clear 3:1 against the canvas ground in all
  seven themes; today's 60% mix is not tested (add it, §9.3). The border and
  the cap never change on selection (`node-chrome.test.tsx:33-46` stays, minus
  the cap) (§10 Q17).
- **Keyboard focus on a node** (ReactFlow makes the wrapper focusable): a 2px
  `outline` in `--aw-select` at 2px offset. Outline, not box-shadow, so it can
  never replace a state glow (`06` §2.12). The selector must be
  `.react-flow .react-flow__node.selectable:focus-visible`: ReactFlow's own
  stylesheet (imported *after* `index.css`) sets
  `.react-flow__node.selectable:focus-visible { outline: none }`
  (`@xyflow/react/dist/style.css:450-453`, specificity 0,3,0), which beats a
  plain `.react-flow__node:focus-visible` — verified in the browser: the plain
  rule computes `outline-style: none`, the scoped one paints.
- **Controls inside a node**: the field/button focus outline (2px
  `--aw-primary` → selection ink, 2px offset), `:focus-visible` only. A
  wrapper that hosts a focusable child uses `has-[:focus-visible]:` rather than
  `focus-within:`.
- **Hover**: a node does not change at rest on hover (no lift, no shadow
  change, no border change). Hover reveals: the sockets grow to 11px selection
  ink with the halo (existing), and the header's ⋯ fades in (§10 Q3). The
  chevron is always shown (it is how a node expands).
- **Selection box**: `--aw-select` hairline + 12–14% wash (unchanged).

### 2.6 Handles and edges

- **Sockets**: unchanged geometry (8px box = the socket; 20px hit area on
  `::before`; edges attach to the box's outer face — `node-chrome.test.tsx:48-63`
  and the e2e gap test stay). At rest a muted 70% dot; on approach, while
  connecting or on focus: 11px, selection ink, soft halo. Assertion pass/fail
  sockets keep `--aw-status-success`/`--aw-status-error` (DESIGN §5).
- **Socket labels** ("Pass", "Fail", "ready", "complete"): 11px/500 sentence
  case on a `NodeChip`-sized key plate, shown on socket hover or socket focus (owner, 2026-12-02),
  in secondary ink — the pass/fail labels may keep their status ink (they name
  an outcome). Both stream outputs get a label. Today each label is a sibling
  revealed by an unnamed `group-hover` on the 8px socket's wrapper
  (`AssertionNode.tsx:89-114`, `StreamOutputHandle.tsx:14-19`), and the
  `ready` socket is `BaseNode`'s own `handleRight`, which has no place for a
  label. So the label is rendered by `NodeHandle` itself (§4.8), as an
  absolutely positioned, `pointer-events: none` child of the Handle element
  (children don't change the handle's `offsetWidth`, so edge attachment is
  untouched), and revealed by one CSS rule next to the handle rules.
- **Edges**: bezier, 1px idle in a new `--aw-edge-idle` (an alpha of the tint
  that clears 3:1 on the canvas ground in every theme — §10 Q6), 1.5px when
  active; state from the source node exactly as `presentationFor` does today
  (`CustomEdge.tsx:66-112`; the idle stroke is written three times — `:99`
  skipped, `:106` idle, `:255` `restStroke` — all three move to the new token).
  Do not touch the fill/head machinery, the
  `--aw-dur-edge-fill` token, `ARM_FRACTION`, or the `transitionend` unmount
  (invariant 6, `edge-motion.test.ts`).
- **Edge midpoint control**: the delete button becomes a 20px round key
  (`bg-key shadow-key`, ghost glyph, error ink on hover), revealed on edge
  hover or focus (as today).
- **Connection line**: dashed `4 4`, selection ink (unchanged).
- **Dashed means metadata** everywhere: skipped edges, notes, frames.

### 2.7 Notes, frames, the failure tile

- **Note** = a canvas object, not a step: a flat plate in `--aw-surface-raised`
  with a **dashed** 1px hairline edge (tint at the border alpha), radius
  `--aw-radius-node`, no tilt, tape, pin, fold or ruled lines; a 14px
  `StickyNote` glyph in secondary ink and the title (13px/600, a bare well
  input) in the head; the body in DM Sans 13px prose (a bare textarea that
  lights its well on hover/focus). No eyebrow text. Selected: the same 2px
  selection ring as a node (§10 Q7).
- **Frame** keeps its dashed tint box (user content: the tint is the user's
  label colour, persisted by name), but its chrome goes neutral: the name pill
  is a key (`bg-key shadow-key`, `--aw-radius-md`, 11px/500, an 8px tint dot
  before the name instead of the tinted border); the swatch strip sits in a
  well; the `NodeResizer` handles use the selection ink (its line stays
  transparent — the dashed border is the outline). The wash stays at 5%
  (§10 Q8).
- **Failure tile** (`NodeFailure`): a slab with the error border and an error
  glyph, 12px title, the message in mono 11px in a well, a `Button xs
  secondary` "Retry". `role="alert"` stays.

### 2.8 Performance and fidelity budget

Glow cost is bounded by run concurrency, not node count (DESIGN §7.1). For
every node at rest:

- **Paint**: one opaque fill, one border, at most **three box-shadow layers**
  on the slab (dark: top highlight, hairline ring, contact shadow), none with
  a blur radius above 2px. No `filter`, `backdrop-filter`,
  `mix-blend-mode`, `will-change`, `contain: paint` (see `index.css:611-629`),
  or `:has()` rule keyed on node content beyond the existing
  `[data-node-expanded]` lift (`index.css:464`).
- **DOM**: no glow layer, no run strip, no rail, no hover-only element
  rendered when hidden (reveal with `opacity`, keep the element so focus can
  reach it, but don't mount extra layers per node). Today's idle node renders
  ~25 elements; the target is not more.
- **JS**: no per-node `ResizeObserver`, `IntersectionObserver`,
  `MutationObserver`, timer or document listener at rest; no new per-node
  store subscription (the existing `expandedNodeIds`/`nodeMenu` selectors in
  `BaseNode` are the budget). The schema-warning popover's listeners mount
  only while open (as today).
- **Zoom**: no React subscription to the viewport in a node. Anything that
  must react to zoom does it in CSS off a variable the canvas root already
  writes (`--aw-group-label-boost`, `WorkflowCanvas.tsx:1267`).
- **Running**: one glow layer and one rail per running node; edges animate one
  head per traversal. Unchanged.
- **Fidelity**: every colour comes from a token readable at paint time, so an
  OS screenshot, the e2e evidence frames and the video re-shoot (phase V) see
  exactly what a user sees; no state depends on a mid-animation frame (the
  breathe never drops below 55% opacity; reduced motion paints the end state).
  Phase V must re-shoot canvas footage **after** Phase 5 lands.

A source-scan test enforces the forbidden list for `components/nodes/`,
`components/atoms/flow/` and `CustomEdge.tsx` (§9.3).

### 2.9 `dark:` and radius sweep

As `07-phase4-pages.md` §2: delete every duplicate `dark:` in a touched file;
keep only value-changing ones (expected: none on the node layer once §2.4's
"neutral body in dark" is expressed without `dark:`). Radii: node pieces use
the node family (`rounded-node`, `-node-tile`, `-node-ctl`, `-node-chip`,
`-node-rail`); canvas fixtures use the chrome family; nothing else. Never touch
`.dark` or rename an `--aw-*` token (invariants 1, 12).

---

## 3. What already covers most of it

- **Atoms**: `Button`, `IconButton` (sizes `xs`–`lg`, `ghost`/`secondary`,
  intents), `Badge`, `Input`/`TextArea`/`Select` (field material),
  `Tooltip`, `Spinner`. Inside `.react-flow` their accent already resolves to
  the selection ink (`index.css:474-488`).
- **Field classes**: `atoms/fieldClasses.ts` (`FIELD_CLASS`,
  `FIELD_BARE_CLASS`, `FIELD_ERROR_CLASS`) — the source of the well look; the
  node classes compose from it at node density.
- **Utilities**: `bg-well`, `shadow-inset`, `bg-key`, `shadow-key`,
  `shadow-lit`, `bg-surface-float`, `shadow-float`, `bg-glint`,
  `bg-surface-hover`.
- **Node tokens**: `--aw-radius-node*`, `--aw-shadow-node-raised`,
  `--aw-glow-*`, `--aw-node-text-muted`, the node motion family. Values may be
  retuned; names stay.
- **`ContextMenu`** (the node ⋯ menu, rendered by the canvas from
  `CanvasStore`) is already a Phase 2 float.

---

## 4. New and changed primitives (Slice 0, except §4.9 = Slice F; keep the set this small)

Types one per file under `src/types/`, exported from `types/index.ts`.

### 4.1 Tokens (values and three additions; `styles/base.css`)

| Token | Today | Target |
|---|---|---|
| `--aw-shadow-node-raised` (light) | `inset 0 1px 0 0 rgb(255 255 255 / 90%), 0 4px 12px -6px rgb(9 9 11 / 10%)` | `0 0 0 1px rgb(30 30 24 / 0.075), 0 1px 2px rgb(30 30 24 / 0.06)` (the light lit edge) |
| `--aw-shadow-node-raised` (dark) | `inset 0 1px 0 0 rgb(255 255 255 / 5%), 0 8px 24px -12px rgb(var(--aw-shade-rgb) / 80%)` | `inset 0 1px 0 rgb(255 255 255 / 0.065), 0 0 0 1px rgb(var(--aw-tint-rgb) / 0.07), 0 1px 2px rgb(var(--aw-shade-rgb) / 0.4)` (ring is outer — §2.1) |
| **new** `--aw-node-wash` | — | `6%` in `:root`, `0%` in `.dark` (§2.4) |
| `--aw-radius-node-tile` | 8px | 6px |
| `--aw-radius-node-ctl` | 8px | 6px |
| `--aw-radius-node-chip` | 6px | 3px |
| `--aw-glow-select` | 2px select at 60% | 2px `var(--aw-select)` (full) — still names `--aw-select` (`status-hue.test.ts:125-140`) |
| **new** `--aw-a-edge` | — | light 0.48, dark 0.40 (retune per theme only if the guard fails; an interface theme that needs its own value redeclares `--aw-a-edge` in its block, like `--aw-a-border`) |
| **new** `--aw-edge-idle` | — | `rgb(var(--aw-tint-rgb) / var(--aw-a-edge))`, declared once in `:root` (never redeclared per theme — `theme-contrast.test.ts` "flips the tint, not a twin" pins that pattern for `--aw-border`) |

The dark lit ring is slightly stronger than the chrome `--aw-lit` (0.07 vs
0.045) because a node sits on the darker sunken canvas with no border at rest;
Slice 0 tunes it by eye against the screenshots and records the value. The
radius retune (§10 Q9) moves the node family onto the chrome's 6/3 steps; the
slab stays 14. Keep the `:root` / `.dark` block layout (invariant 13). The
new tokens are additions; no existing `--aw-*` name changes (invariant 1).

### 4.2 `NodeChip` (`atoms/flow/NodeChip.tsx`)

Replaces ~15 hand-rolled chip spans.

```ts
// types/NodeChipProps.ts
export interface NodeChipProps {
  children: ReactNode;
  /** Neutral unless the chip reports a run outcome. */
  tone?: "neutral" | "success" | "error" | "warning" | "running";
  icon?: ReactNode;        // 12px lucide glyph, aria-hidden
  mono?: boolean;          // code-like content (`OrderService/Watch`, `1.5s` is not mono)
  title?: string;          // full text when truncated
  className?: string;
}
```

Neutral: `bg-surface-hover` (the tint at 8%), secondary ink, 11px/500, `tabular-nums`, `rounded-node-chip`, `px-1.5`,
height 18px. A tone: exactly `Badge`'s tone classes (`bg-status-x/10
text-status-x`, `atoms/Badge.tsx:17-21`), which `theme-contrast.test.ts`
already holds to 4.5:1 — don't invent a second wash. Renders a `<span>`;
never interactive. (Why not `Badge` itself: it is 600 weight, has no `mono`,
and its `className` cannot change weight or radius without a merge utility.)

### 4.3 `BaseNode` shell (changed)

Props (`types/BaseNodeProps.ts`):

- **remove** `tileHue` (finding 1; §10 Q1 option A). Slice 0 deletes the
  prop from every caller (§9.3 lists the exact lines). If the owner picks
  option B, `tileHue` is removed anyway and HTTP alone colours the method word
  of its rest line (§5.2).
- **remove** `titleExtra` (an alias of `typeChip`, `:229`; no caller passes
  it).
- **add** `invalid?: boolean` (§2.4 precedence, §5.3).
- `typeChip` stays (`ReactNode`, expected to be `NodeChip`s).
- `handleRight` (`NodeHandleConfig`) gains `label?: string`, forwarded to
  `NodeHandle` (§4.8).

Rendering:

- Slab: `rounded-node border border-transparent bg-surface-raised
  shadow-node-raised text-xs`, state border classes from the matrix, no
  `border-t-[3px]`, no inline style.
- Status matrix `surface`: the light washes read `--aw-node-wash` (§2.4);
  idle, success and skipped are plain `bg-surface-raised`. No `dark:` left in
  the matrix (`border-border dark:border-border-dark` → `border-transparent`).
- Tile: `h-7 w-7 rounded-node-tile bg-well shadow-inset text-text-secondary`.
- Header: tile · title · chips · glyph (none at idle) · ⋯ · chevron.
  - ⋯ keeps its `IconButton` and every prop it has (`nodrag`, `aria-label`,
    `aria-haspopup`, `aria-expanded`, the mousedown/click handlers,
    `BaseNode.tsx:385-416`). Reveal: the slab's wrapper gets `group/node`;
    the button gets `opacity-0 group-hover/node:opacity-100
    focus-visible:opacity-100` at rest and plain `opacity-100` **instead**
    (not in addition — two `opacity-*` utilities resolve by stylesheet order)
    when `selected` or `menuOpen`, with an opacity transition on
    `--aw-dur-fast` and `motion-reduce:transition-none`. The slab's
    `className` must not change with `selected` (`node-chrome.test.tsx:33-46`
    compares it); the ⋯ button's may. Never `hidden`/`invisible`/`display:none`
    — it stays in the tab order. Use the *named* group: unnamed `group`
    already exists inside nodes (`StreamOutputHandle`, `BrowserScreenshot`)
    and `group-hover` would match those too.
  - Chevron: `IconButton size="xs" variant="ghost" className="nodrag"` with
    `aria-expanded`, `aria-label` "Expand node"/"Collapse node", **and
    `title` kept exactly "Expand"/"Collapse"**: `CallWorkflowNode.test.tsx:75`,
    `:119` and `BrowserNode.test.tsx:55`, `:83`, `:103` click it with
    `getByTitle("Expand")`, and those files belong to wave-1 slices, not to
    Slice 0. (`BaseNode.test.tsx:167`, `:307` and the e2e spec match the name
    with `/expand/i` / `/expand|collapse/i`, which "Expand node" satisfies.)
- No hairline under the header at rest; the rest line sits under the title in
  the same plate. A hairline (`border-t border-border`) separates the header
  from an **expanded** body or a run strip.
- Skipped: title in secondary ink, body "skipped" in DM Sans.

### 4.4 `NodeRunStrip` and `NodeRunLine` (changed)

- `types/NodeRunLine.ts` gains `figure?: boolean`: the operation is a number
  (status code, count) and renders DM Sans 600 tabular instead of mono.
- When finished with no `resultSummary`, fall back to the **rest line**, not
  the activity line (new prop `restLine`, passed by `BaseNode`), so a finished
  node never reads in the present tense (§1.2). Running is unchanged.
- Rail track: `bg-well` instead of `bg-surface-overlay`.
- Metrics row unchanged (11px, node-muted, tabular, em dash for a missing
  value — `BaseNode.test.tsx:346-361`).

### 4.5 Node field classes (`atoms/flow/nodeControlClasses.ts`, changed)

- `NODE_CONTROL_BASE` drops `border` (it is shared by both colour sets, and
  a `border` there plus `border-0` in a colour set would resolve by
  stylesheet order, not class order); it keeps `nodrag`, `rounded-node-ctl`
  and the focus-outline width/offset.
- `NODE_CONTROL_RESTING` → `bg-well shadow-inset text-text-primary
  placeholder:text-text-muted focus-visible:outline-(--aw-primary)`.
- `NODE_CONTROL_INVALID` → `bg-well shadow-inset inset-ring-1
  inset-ring-status-error focus-visible:outline-(--aw-status-error)` (text stays
  ink; the message carries the error).
- `NODE_LABEL_CLASS` → `block pb-1 text-xs font-medium text-text-secondary`
  (500, not 600). `NodeField.tsx` imports it, so it needs no edit.
- `NODE_ERROR_CLASS` → `block pt-1 text-xs text-status-error` (the one error-ink
  spelling the guard allows, §7).
- Export a new `NODE_PREVIEW_CLASS` (`rounded-node-ctl bg-well shadow-inset
  px-2 py-1.5 font-mono text-xs text-text-secondary`) for read-only code and
  descriptions.
- `nodeControlClasses.test.ts` pins the well and the absence of `border-border`.

### 4.6 `ScrollableNodeTextArea` (changed)

Wrapper: `bg-well shadow-inset rounded-node-ctl`, no border,
`has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-(--aw-primary)
has-[:focus-visible]:outline-offset-(--aw-focus-ring-offset)`. Keep
`overflow-clip focus-within:overflow-auto` exactly (the compositing note at
`:4-20` is the reason it exists, and `ScrollableNodeTextArea.test.tsx` pins
it). Test: the wrapper carries the `has-[:focus-visible]` ring classes and no
`focus-within:outline`.

### 4.7 `OpenNodeEditorButton` (changed)

Two appearances, one new prop `appearance?: "button" | "frame"` (default
`"button"`):

- `"button"`: renders `Button variant="ghost" size="xs" icon={<ExternalLink/>}`
  with `className="nodrag …"` instead of accent text.
- `"frame"`: a bare `<button>` around arbitrary content (no height, no
  padding, `nodrag`, the focus outline, `rounded-node-ctl`). The browser
  node's screenshot (`BrowserNodeBody.tsx:43-48`) needs this: its label is a
  full-width image, and `Button size="xs"` fixes the height at 24px (`h-6`) —
  a `className="block w-full"` cannot undo that without a merge utility.

Slice 0 changes the component and its props type; Slice D switches the
screenshot call to `appearance="frame"` (until then the screenshot renders
inside a 24px ghost button — an expected, temporary glitch between Slice 0
and Slice D; say so in Slice 0's report).

### 4.8 `NodeHandle` / socket labels

New `atoms/flow/SocketLabel.tsx` (`{ children, tone?: "neutral" | "success" |
"error" }`, class `aw-socket-label`): the label plate (§2.6).

`NodeHandle` gains `label?: string` and `labelTone?` (types:
`NodeHandleProps.ts`; `NodeHandleConfig.ts` gains `label?`) and renders
`<SocketLabel>` as a child of the `Handle`, positioned to the left of a right
socket. Fix the stale comment (`:7-9`). One CSS rule in the handle section of
`index.css` reveals it, next to the existing dot rule (`index.css:707-716`):
`.react-flow__handle.aw-node-handle:hover .aw-socket-label,
.react-flow__handle.aw-node-handle:focus-visible .aw-socket-label { opacity: 1 }`
— the socket itself, not the whole node: on node hover the inward plates
covered the type chip and rest line of narrow nodes (Slice D review; owner
chose socket hover, 2026-12-02, landing in Slice V)
(opacity transition on `--aw-dur-fast`, none under reduced motion).

Wiring is per slice, because the callers are theirs: Slice B makes
`BranchHandle` pass `label`/`labelTone` to `NodeHandle` and drops its own
label `<div>`; Slice D does the same in `StreamOutputHandle` and adds
`label: "ready"` to `STREAM_NODE_HANDLES.handleRight`.

### 4.9 Minimap paint (`utils/minimapPaint.ts`, new)

```ts
export function minimapNodeColor(node: Node<WorkflowCanvasNodeData>): string
export function minimapNodeStroke(node: Node<WorkflowCanvasNodeData>): string
```

State only: running → `--aw-status-running`, success → `--aw-status-success`,
error → `--aw-status-error`, warning → `--aw-status-warning`; frames →
tint at 14%; notes → tint at 30%; everything else idle → `--aw-text-muted`.
No per-type hues. Stroke: error red, else transparent. Unit test per branch.
`RunMiniMap` paints each node rect with `style={{ fill, stroke, strokeWidth }}`
(an inline style beats the stylesheet; presentation attributes don't) and
stops writing `fill` on the mask path; `RunMiniMapPaint` loses `maskColor`
(the mask is painted by `index.css:571-577` alone, as it already is in
practice). A new `components/__tests__/RunMiniMap.test.tsx` (there is none
today; `utils/__tests__/minimapView.test.ts` covers only the view maths;
render inside `ReactFlowProvider`) asserts the inline style.

**All of the minimap belongs to Slice F** — `minimapPaint.ts`, `RunMiniMap.tsx`,
`types/RunMiniMapPaint.ts`, the new test and the `WorkflowCanvas` wiring — so
the `maskColor` removal and its only caller (`WorkflowCanvas.tsx:2223`) change
in one slice and typecheck never breaks between slices. Slice 0 only restyles
the minimap *frame* in CSS (§4.10).

### 4.10 CSS (`index.css` canvas block, Slice 0)

- One wrapper reset for **every** node type: `.react-flow .react-flow__node {
  background-color: transparent; border: 0; padding: 0; }` (0,2,0 beats
  ReactFlow's 0,1,0 default-type rules without `!important`); keep the
  group block's own `.react-flow__node-group` rule (`:850-855`, Slice E's
  section) untouched; delete `.dark .react-flow__node` and both per-type lists
  (`:451-455`, `:787-811`). Dropping the `color: var(--aw-text-primary)` in
  `:454` is safe: `body` already sets it (`base.css:677`). Fixes finding 14.
- Canvas ground: **delete** `.dark .react-flow` (`:446-448`) and add nothing:
  the canvas root already paints `bg-surface-sunken`
  (`WorkflowCanvas.tsx:2082`) and the ReactFlow root is `bg-transparent`
  (`:2092`). Leave the `.react-flow { … }` block exactly as it is
  (`status-hue.test.ts:125-131` reads it with `/\n\.react-flow \{([^}]*)\}/`).
  Fixes finding 15 (§10 Q10).
- Edge baseline: `.react-flow .react-flow__edge-path { stroke:
  var(--aw-edge-idle) }`, delete the dead dark rule (`:499-501`).
- Node focus: `.react-flow .react-flow__node.selectable:focus-visible {
  outline: 2px solid var(--aw-select); outline-offset: 2px; border-radius:
  var(--aw-radius-node) }` — this exact selector (§2.5).
- Socket label reveal rule (§4.8), in the handle section.
- Controls and minimap frame: float material (`background:
  rgb(var(--aw-surface-float-rgb)); box-shadow: var(--aw-shadow-float);
  border: 0; border-radius: var(--aw-radius-lg)`); controls buttons 30px,
  transparent, `--aw-glint` on hover, no inner borders, the chrome focus
  outline. The minimap frame will not show until Slice F trims the inline
  `miniMapStyle` (`WorkflowCanvas.tsx:243-250` sets background, border and
  radius inline, which beat the stylesheet) — expected between 0 and F.

---

## 5. Per node

Everything below is on top of the shell (§4.3), which every `BaseNode` node
gets for free once Slice 0 lands. Each node slice also: sets `figure: true`
on any `restLine`/`activityLine`/`resultSummary` it builds whose operation is
a number (status code, count, duration — the lines are built in each node
file, nowhere else); keeps every existing `aria-label`, `title` and test id
it does not explicitly rename here; and puts `nodrag` on every control it
swaps for an atom (§2.1).

### 5.1 Start and End (`atoms/flow/TerminalNode.tsx`)

- Presets lose `tileHue`; Start's glyph `Play` and End's `Square` in secondary
  ink in the well tile. Start is no longer green at rest.
- The expanded description moves into `NODE_PREVIEW_CLASS`-style prose (DM
  Sans 12, secondary, in a well) instead of a bordered overlay box (`:84`).
- `dark:` 3 → 0.

### 5.2 HTTP request (`nodes/HTTPRequestNode.tsx`, + `ExtractorForm`, `FileUploadSection`, `BeautifyButton`)

- Rest line: `POST` in mono 500 ink, URL in mono node-muted (as today).
  Option B only: the method word in `text-method-*`.
- Type chips → `NodeChip`: branches (`Snowflake` + `3x`), attempts (`Repeat` +
  `2`), neutral.
- Schema warning: the trigger is `NodeChip tone="warning"` inside a real
  `<button>` ("Check API" → "Check the API"); the popover is the float material
  (§2.1), 12px text, "Swagger warning" heading in ink with a warning glyph, a
  `KeyValueList`-style pair for Refreshed/Source. Keep its open/close
  behaviour and labels (`aria-label="Show Swagger warning details"`).
- Expanded body:
  - method select → node select field (well), plain ink text; no method
    wash (`methodBadgeClasses` deleted);
  - URL → node field well;
  - summary chips → neutral `NodeChip`s ("1 header", "1 extractor", body
    preview mono);
  - the redundant inner `{isExpanded && …}` (`:539`) goes;
  - key=value textareas: labels sentence case ("Query parameters", "Path
    variables"), hints as today;
  - extractors: a row per extractor, `name ← path` both in mono ink on well
    chips, delete as `IconButton xs ghost` with an accessible name
    ("Delete extractor token"); "No extractors yet" in node-muted;
  - response preview: metadata chips neutral; body in a
    `ScrollableNodeTextArea`-like well (read-only), error state = the field
    error ring + error text line, not a red-tinted box; the two toggles become
    `IconButton xs ghost` with their existing `aria-label`s.
- `ExtractorForm`, `FileUploadSection`, `BeautifyButton` are shared with
  `HTTPRequestConfigPanel` (modal), and `BeautifyButton` also with
  `WorkflowJsonEditor` (chrome). Sweep them to atoms/field classes so they
  read right in **every** place; run the node-modal e2e and open the workflow
  JSON editor once by hand. `NodeModal.test.ts:145-163` source-scans
  `HTTPRequestConfigPanel` for `<ExtractorForm` / `<BeautifyButton` and the
  `normalizeExtractorPath` export — keep those names and exports.
- `HTTPRequestNode.tsx:407` (`const tileHue = …`) and `:463` were removed in
  Slice 0; `methodBadgeClasses` (`:96-104`) goes here.
- `dark:` 27 → 0 (+ `ExtractorForm` 7 → 0).

### 5.3 Assertion (`nodes/AssertionNode.tsx`, + `AssertionEditor.tsx`)

- Tile: `ListChecks`, neutral. The `typeChip` result is a `NodeChip` with
  tone `error`/`success` — it reports an outcome, so it may carry a hue; it
  shows only after a run. A failure reads "N failed" (the "passed" metric
  keeps the ratio, `1/2`); a full pass reads `2/2` (§9.6b).
- The outcome is read from the run's node result,
  `executionResult.assertions` (one `AssertionEvaluation` per configured
  rule; `outcome` decides pass, fail and skipped, as the node modal and the
  reporters do), through `utils/assertionEvaluations.ts`. A new run clears
  it; it appears with the end-of-run hydration or when a run is opened from
  history. A result whose rule count, or any rule's source, path or
  operator, no longer matches the configured rules is dropped whole, so a
  verdict never lands beside a different rule; an edit to only the expected
  value keeps the verdict (the evaluation records its type, not the value).
- Sockets: `BranchHandle` keeps the pinned success/error colours and passes
  `label="Pass"`/`"Fail"` with `labelTone` to `NodeHandle` (§4.8), deleting
  its own label `<div>` (`:101-112`).
- `data.invalid`: today `ring-2 ring-(--aw-status-error)` on the slab
  (`:392`), which collides with the selection ring's box-shadow. Move it to the
  error **border** colour + an error line in the body ("Fix the highlighted
  assertion"), via the `BaseNode` prop `invalid` (Slice 0) — precedence in
  §2.4.
- "Add Assertion" (`:256-263`): the visible text becomes "Add assertion"
  (its `aria-label` already is).
- Add form: a well panel (`bg-well` group, no border) with node fields;
  labels "Assert on", "Path", "Operator", "Expected value"/"Expected count";
  "Add assertion" as `Button size="xs" variant="secondary" fullWidth`.
- Assertion rows: path in mono **ink** (not green), operator in secondary,
  expected value in a mono well chip; after a run, a `NodeChip` "Passed" /
  "Failed" with the reason under it in error ink (the evaluation's `detail`,
  else a phrase for its `reasonCode`/`actualState` — "Value is missing",
  "Value does not match"; never a value), or a neutral "Skipped" for a rule
  the run never reached; edit/delete as
  `IconButton xs ghost` named "Edit assertion N" / "Delete assertion N".
- Help box → two lines of 12px node-muted prose ("Connect Pass for all-pass,
  Fail for any failure." and "Paths read `prev.*` or `variables.*`, e.g.
  `body.data[0].id`."), mono for the code, no info wash.
- `AssertionEditor` (node only): sweep (11 `dark:`, 4 stock radii) onto node
  field classes and `Button xs`.

### 5.4 Delay (`nodes/DelayNode.tsx`)

- Neutral tile (`Clock`); duration chip neutral `NodeChip` (`1.5s`, DM Sans
  tabular — not mono, not amber).
- Rest line "waits 1.5s"; the figure in DM Sans.
- Expanded: a node input well + "ms" suffix in secondary.

### 5.5 Merge (`nodes/MergeNode.tsx`)

- Neutral tile (`GitMerge`); incoming chip `NodeChip` with `ArrowLeft` and
  `2` (no violet).
- Replace the read-only `<select>` (finding 8) with a static row: strategy
  glyph + "Waits for all branches (AND)" in ink + `OpenNodeEditorButton`
  "Change strategy". Labels sentence case.
- Branch mapping: rows on wells; `prev[0]` in mono ink (no violet); result
  box as a well with a `NodeChip` per outcome; the strategy warning as a
  warning line (glyph + warning ink text), not a tinted box.
- `dark:` 20 → 0.

### 5.6 Call workflow (`nodes/CallWorkflowNode.tsx`)

- Neutral tile (`Workflow`); mapping chip neutral (`ArrowRightLeft` + `1/1`).
- Sub-workflow summary: a well block; passed/failed glyphs keep their status
  colour (they report an outcome); "Open this run in the target workflow" and
  per-iteration "Open" become `Button xs ghost` with `ExternalLink`.
- `dark:` 4 → 0.

### 5.7 Browser (`nodes/BrowserNode.tsx`, `BrowserNodeBody.tsx`, + `BrowserScreenshot`)

- Neutral tile (action glyph); type chip `NodeChip` "Web" (sentence case,
  neutral); "needs secret" (today `Badge variant="warning"`,
  `BrowserNode.tsx:68`) becomes `NodeChip tone="warning"` with the same
  `title` (it reports a state that fails the run).
- Body: label/value pairs as a compact two-column list; the "Run the workflow
  to see…" hint in node-muted; the error as error text (already
  `role="alert"`, drop the `dark:` twin); the screenshot's
  `OpenNodeEditorButton` switches to `appearance="frame"` (§4.7); the "Full
  result" link (`BrowserNodeBody.tsx:65`) stays the default button
  appearance. Screenshot framed in a well (`BrowserScreenshot`, shared with
  `BrowserOutputPanel` — sweep its 8 `dark:` and 4 radii there;
  `molecules/BrowserScreenshot.test.tsx` must pass; run the node-modal e2e).

### 5.8 gRPC, SSE, WebSocket (`nodes/{Grpc,Sse,Websocket}Node.tsx`, `atoms/flow/StreamOutputHandle.tsx`)

- Neutral tiles (`Waypoints`, `Radio`, `Cable`); type chips `NodeChip`
  "gRPC", "SSE", "WS" (neutral).
- `StreamOutputHandle`: passes `label="complete"` to `NodeHandle` (§4.8) and
  deletes its own uppercase, tracked `<span>` (`:16`); `STREAM_NODE_HANDLES`
  adds `label: "ready"` to `handleRight` (`BaseNode` forwards it). Keep the
  handle ids `ready`/`complete` and the `offsetY`/`top` geometry exactly
  (`utils/grpcStreamEdges.test.ts` and saved edges depend on the ids).
- Result lines with figures (`received 3 events` → `3 events` figure-first)
  where the data is a count.

### 5.9 Note (`nodes/NoteNode.tsx`)

As §2.7 (§10 Q7). Keep `aria-label="Canvas note: …"`, `aria-label="Note
title"`, `aria-label="Content for …"`, the `w-[236px]` width (or move to a
named width) and the in-place editing. Title: `Input variant="bare"` at 13px
600 (the bare field already lights its well on focus and draws no ring — the
note title is focused by click, so that is right), with `className="nodrag"`.
Body: `TextArea` has no `variant` prop today, and its className cannot
override `FIELD_CLASS`'s `bg-well shadow-inset` / focus outline (no merge
utility — that is why today's code needs `border-0! bg-transparent!`). So
Slice E adds `variant?: "field" | "bare"` to `TextArea` exactly as `Input`
has it (`types/TextAreaProps.ts`, `atoms/TextArea.tsx`: `variant === "bare" ?
FIELD_BARE_CLASS : FIELD_CLASS`; one case in `atoms/atoms.test.tsx`), and the
note body uses `TextArea variant="bare" size="xs" className="nodrag …"` with
the `!` overrides gone. Update `NoteNode.test.tsx:37`: delete the
`getByText("Annotation")` assertion and assert
`queryByText("Annotation")` is null; lines 34, 36, 38, 39 stay.

### 5.10 Frame (`nodes/GroupNode.tsx`, `index.css` `.aw-group*`)

As §2.7 (§10 Q8). `NodeResizer` `color="var(--aw-select)"`. The pill keeps
`.aw-group-handle` (it is the drag handle and `canvas-groups.spec.ts:96`,
`:157`, `:193` select it). The swatch buttons keep `aria-pressed` and their
names. The `--aw-radius-node, 8px` fallback goes (the token always exists).
Keep `pointer-events` rules exactly (`index.css:850-861`).

### 5.11 Failure tile (`atoms/flow/NodeBoundary.tsx`)

As §2.7. `NodeBoundary.test.tsx` asserts the alert and Retry; keep the names.

---

## 6. Edges and canvas fixtures

| Piece | File | Change |
|---|---|---|
| Idle edge stroke | `CustomEdge.tsx:99`, `:106`, `:255` | `var(--aw-edge-idle)` instead of `var(--aw-border)` (skipped keeps the dash). Nothing else in the fill machinery moves. Update `CustomEdge.test.ts:13`, `:70`, which pin `var(--aw-border)` |
| Edge delete | `CustomEdge.tsx:336-344` | 20px round key, ghost glyph, error ink on hover; reveal unchanged |
| Connection line | `WorkflowCanvas.tsx:227-231` | unchanged |
| Background dots | `WorkflowCanvas.tsx:2158-2169` | unchanged (2.5px, 24px, muted 22%) — re-check on the sunken ground; if it disappears in dark, raise the mix in Slice F with owner sign-off |
| Canvas ground | `index.css:446-448` | delete the dark override; the root's `bg-surface-sunken` shows (§4.10, Slice 0) |
| Controls | `index.css:532-556` | float material, 30px ghost buttons (§4.10) |
| Minimap | `RunMiniMap.tsx`, `types/RunMiniMapPaint.ts`, `utils/minimapPaint.ts`, `WorkflowCanvas.tsx:243-250`, `:1881-1909`, `:2214-2229` (Slice F); `index.css:559-577` (Slice 0) | float frame (the inline `miniMapStyle` keeps size and margin only), fills via inline `style`, state-only paint, no `maskColor` (§4.9) |
| Selection box | `index.css:601-609` | unchanged |
| Attribution | `index.css:585-598` | unchanged |
| Toolbar | `organisms/CanvasToolbar.tsx:124` | float material (`bg-surface-float shadow-float rounded-(--aw-radius-lg)`, no border), sweep `dark:` (§10 Q12) |
| Run-follow pill | `molecules/RunFollowPill.tsx:22` | float material, the locate glyph in ink (it is on the canvas route; accent stays off) |
| Add-node stack | `AddNodesPanel.tsx:42`, `:56`, `:74` | 36px `IconButton`-like plates: panel toggle `secondary`, "+" `secondary` (not the accent fill) (§10 Q11); `rounded-(--aw-radius-md)`; the palette popover (`:74`) is a float (`bg-surface-float shadow-float rounded-(--aw-radius-lg)`, no border) — its *contents* (`NodePalette*`) stay out of scope; sweep `dark:`. `AddNodesPanel` renders outside `<ReactFlow>` (`WorkflowCanvas.tsx:2302`), so its `--aw-primary` is the real accent |
| Empty hint | `atoms/EmptyCanvasHint.tsx` | sweep its 4 `dark:` |

The toolbar and its fixtures are chrome (DESIGN §7 "Where the exception
stops"), so they may keep the accent where the chrome would: Run stays the one
primary. The "+" demotion is a one-primary-per-view call, not a canvas-accent
one.

---

## 7. Tests at risk (and what each slice does with them)

| Test | Pins | Action |
|---|---|---|
| `components/__tests__/node-chrome.test.tsx:20-31` | the 3px kind cap | rewrite: "draws no kind hue at rest" (no `border-t-[3px]`, no inline `borderTopColor`) — Slice 0 |
| `node-chrome.test.tsx:33-46` | selection leaves border alone | keep (drop the cap half and the `tileHue` props) — Slice 0 |
| `node-chrome.test.tsx:48-63` | 8px socket | keep; drop its `tileHue` prop (`:56`) or typecheck fails — Slice 0 |
| `atoms/flow/BaseNode.test.tsx` | state matrix, glow layer, rest line, menu, expansion; chevron by `/expand/i` (`:167`, `:307`) | keep; add: idle renders no status glyph, header ⋯ stays in the tab order while hidden, finished-without-summary shows the rest line, `invalid` sets the error border without a glow layer and loses to a run state |
| `nodes/CallWorkflowNode.test.tsx:75`, `:119`, `nodes/BrowserNode.test.tsx:55`, `:83`, `:103` | click the chevron with `getByTitle("Expand")` | must pass **unchanged** after Slice 0 — that is why the chevron keeps `title="Expand"` (§4.3) |
| `components/__tests__/node-layer-contrast.test.ts` | text and border floors on the slab; an "assertion tile hue" (`--aw-status-info`) row | delete the tile-hue row (no tile hue any more); add `--aw-edge-idle` ≥ 3:1 composited over `--aw-surface-sunken` (use `over()` from `themeTokens.ts`), `--aw-select` ≥ 3:1 on the sunken ground, node-muted on `--aw-well` over raised ≥ 3:1, every theme |
| `components/CustomEdge.test.ts:13`, `:70` | idle stroke is `var(--aw-border)` | update to `var(--aw-edge-idle)` — Slice F |
| `components/__tests__/status-hue.test.ts:125-140` | `.react-flow { … }` block and `--aw-glow-select` naming | keep the block shape; `--aw-glow-select` still names `var(--aw-select)` |
| `components/__tests__/edge-motion.test.ts` | no `animated`, no pinned stroke outside `CustomEdge`, head lifecycle | must pass unchanged |
| `components/__tests__/design-tokens.test.ts` | no hex in TSX | must pass |
| `styles/__tests__/theme-contrast.test.ts` | status ink on its own wash | `NodeChip` tones reuse the Badge wash; nothing to add |
| `atoms/flow/nodeControlClasses.test.ts` | class strings | update to the well |
| `atoms/flow/ScrollableNodeTextArea.test.tsx` | not a scroller until focused | keep; add the ring classes |
| `nodes/NoteNode.test.tsx:37` | "Annotation" | update (§5.9) |
| `nodes/{BrowserNode,CallWorkflowNode,GrpcNode,GroupNode,TerminalNode}.test.tsx` | node behaviour | must pass; update only chip text if they query it |
| `components/__tests__/WorkflowCanvas.invariants.test.ts` | canvas invariants | must pass unchanged |
| `components/__tests__/AddNodesPanel.test.tsx`, `organisms/__tests__/CanvasToolbar.test.tsx`, `organisms/CanvasToolbar.test.ts`, `organisms/__tests__/CanvasToolbarRecordControl.test.tsx`, `atoms/EmptyCanvasHint.test.tsx` | button names/classes (`z-20`, `flex-nowrap`, `p-0!`, `focus:outline-hidden`, `pointer-events-none`, `items-end pb-24`) | keep those classes; update other classes only |
| `molecules/BrowserScreenshot.test.tsx` | the shared screenshot | must pass — Slice D |
| `atoms/atoms.test.tsx` | atom classes | add one `TextArea variant="bare"` case — Slice E |
| `utils/grpcStreamEdges.test.ts` | stream handle ids | must pass unchanged — Slice D |
| e2e `node-canvas-visual.spec.ts` | the chevron's `/expand\|collapse/i` name, `Node status: …` labels, `Node metrics` group, edge gap < 1.5px, keyboard edge delete, reduced motion | must pass; extended in Slice V |
| e2e `canvas-groups.spec.ts` | `.aw-group-handle`, frame geometry | must pass |
| e2e `accessibility.spec.ts:134` ("canvas shell"), `:153` ("node editor dialog") | axe WCAG 2.1 AA on the canvas and on the node modal (there is no node-focus test) | must pass (axe will catch contrast on the new chips) |
| e2e `template-autocomplete.spec.ts` | in-node "Request URL" field | must pass |
| e2e `canvas-undo`, `desktop-smoke`, `tutorial`, `node-modal` | canvas presence, modal | must pass |

New tests (Slice 0):

- `components/__tests__/node-rest-quiet.test.ts` — the guard for findings
  1–2. Exact specification:
  - **Scans** every `*.ts`/`*.tsx` under `components/nodes/` and
    `components/atoms/flow/` except `*.test.*`, after stripping comments
    (`/* … */`, `{/* … */}`, `// …` to end of line) so prose that names a
    token does not trip it (`BaseNode.tsx:214` mentions
    `var(--aw-method-post)` in a comment today).
  - **Method pattern** (forbidden everywhere under option A):
    `/\b(?:text|bg|border|ring|fill|stroke|outline)-method-|--aw-method-/`.
    Not `/method-/`: that would also match identifiers. Under option B,
    `HTTPRequestNode.tsx` alone may contain `text-method-`.
  - **Status pattern**:
    `/status-(?:success|error|warning|running|info)\b|--aw-branch-edge/`.
    Allowed without a line list: `BaseNode.tsx`, `NodeRunStrip.tsx`,
    `NodeBoundary.tsx`, `NodeChip.tsx`, `SocketLabel.tsx`. Allowed in any
    scanned file: the exact error/warning *ink* classes `text-status-error`,
    `hover:text-status-error!`, `text-status-warning` (error copy, a
    destructive hover, a warning glyph or line — never a wash or border).
    Slices normalise `text-(--aw-status-x)` to the `text-status-x` utility
    (same colour) so one spelling is allowed, not two.
    Everything else is an explicit `Record<file, string[]>` of matched
    substrings, which after wave 1 should hold only: `AssertionNode.tsx` →
    `--aw-status-success`, `--aw-status-error` (the `BranchHandle` colours,
    `AssertionNode.tsx:307`, `:313`), `text-status-success` (a passed row's
    glyph); `CallWorkflowNode.tsx` → `text-status-success` (passed glyph).
    A new entry needs a reason in a comment next to it.
  - **Pending list**: `Record<file, true>` of files allowed to fail until
    their wave-1 slice lands — `HTTPRequestNode.tsx` (A),
    `AssertionNode.tsx` (B), `DelayNode.tsx`, `MergeNode.tsx`,
    `CallWorkflowNode.tsx` (C), `BrowserNode.tsx`, `BrowserNodeBody.tsx`,
    `GrpcNode.tsx`, `SseNode.tsx`, `WebsocketNode.tsx` (D), `NoteNode.tsx`
    (E). A second assertion fails if a pending file is already clean, so each
    slice must remove its own entries. Slice 0 builds the list by running the
    test, not from this paragraph.
- `components/__tests__/node-perf-budget.test.ts` — source scan of the same
  files plus `components/CustomEdge.tsx`, comments stripped, for
  `/\b(?:backdrop-[a-z]|blur-|drop-shadow|will-change)|\bfilter:|(?:^|\s|")filter-|\bnew (?:Resize|Intersection|Mutation)Observer\b|\bsetInterval\(/`.
  Do **not** match bare `filter` or `blur`: `.filter(Boolean)` is in
  `BaseNode.tsx` and four other node files, and `GroupNode.tsx:77` calls
  `event.currentTarget.blur()`. `document.addEventListener` is not forbidden
  (the schema popover's open-only listeners, `HTTPRequestNode.tsx:143-147`).
  Plus a `base.css` check: in each of `--aw-shadow-node-raised`'s
  declarations, no shadow layer has a blur radius above 2px and there are at
  most three layers.
- `utils/minimapPaint.test.ts` (§4.9, Slice F), `atoms/flow/NodeChip.test.tsx`,
  `atoms/flow/SocketLabel.test.tsx`.

---

## 8. Visual baselines: how Phase 5 owns them

**What exists today.** `e2e/node-canvas-visual.spec.ts` does not compare
pixels: it writes evidence PNGs to `../.omo/evidence/node-redesign/after/`
(repo root, git-ignored, `.gitignore:32`) — 17 files today, idle, selected,
expanded, running, mixed and close-up in dark and light, plus reduced-motion
dark — and asserts what a screenshot can't (no idle glow, failure persists,
metrics row, edge gap, keyboard edge delete, no running animation under reduced
motion). The `before/` and `reference/` folders its header mentions are not on
this machine. There is no `toHaveScreenshot` anywhere in `e2e/`.

**Process (recommended, §10 Q13):**

1. **P — capture "before"** (orchestrator, before Slice 0, at `fb1e0662`):
   - run `npx playwright test e2e/node-canvas-visual.spec.ts` unchanged, then
     copy `.omo/evidence/node-redesign/after/` to
     `.omo/evidence/node-redesign/before/` (17 frames, dark + light);
   - copy this brief's harness out of the scratch folder (§ header) to
     `.omo/evidence/node-redesign/harness/shoot.mjs` (git-ignored, but not
     cleared like a scratch folder), change its theme loop
     (`shoot.mjs:105`, today light/dark/Mocha) to all seven theme ids
     (`app/shared/constants/themeIds.ts`), and run it against the dev server
     (`npm run dev:renderer`, port 3000) into `before-full/`. If the scratch
     copy is already gone, the brief's §1.5 frame list and the 15-node
     fixture in Slice V's spec are the spec to rebuild it from — but then
     "before" must be shot from a checkout of `fb1e0662` (a separate
     worktree), not from the shared one.
2. **Each slice** runs the spec; its frames land in `after/`. Wave-1 slices
   share one worktree and one `after/` folder, so frames are only meaningful
   for the slice's own nodes and only once the slice has finished; the
   reviewer re-runs the spec on the committed state before looking.
3. **Slice V — extend the spec**, still evidence-only:
   - an env override for the output folder (`AW_EVIDENCE_DIR`, default
     `after`);
   - the theme loop covers `light`, `dark` and `catppuccin-mocha` (the
     three-theme set used for every brief), driven through
     `apiweave:v1:themePreference`;
   - a second workflow fixture with the node kinds the 8-node graph lacks
     (gRPC streaming, SSE, WebSocket, browser, call workflow, a frame, a
     note) and its own idle/hover/selected/mixed/finished frames; the 8-node
     graph and its edge-gap test stay as they are;
   - new computed-style assertions that make the bugs in §1.3 impossible to
     reintroduce: every `.react-flow__node` wrapper has a transparent
     background (finding 14); a minimap node's computed `fill` is not
     `rgb(226, 226, 226)` and a failed node's is the error colour (12); an
     idle edge's computed stroke resolves to `--aw-edge-idle` (11); no idle
     node has a status glyph (18); a keyboard-focused node wrapper (focus it,
     then press Shift so `:focus-visible` applies) computes
     `outline-style: solid` (§2.5 — the ReactFlow specificity trap);
     the `.react-flow` element's computed background is transparent and the
     canvas root's is `--aw-surface-sunken` in dark (15);
     `document.getAnimations()` is empty on an idle canvas.
4. **Review sheet.** After Slice V, the orchestrator re-runs the harness into
   `after-full/` (same frames, same seven themes) and builds side-by-side
   sheets (`before | after`, one row per frame and theme) under `.omo/`,
   e.g. with ImageMagick `magick before-full/x.png after-full/x.png +append`,
   plus a seven-theme grid of the mixed-run frame. Nothing generated goes
   into git.
5. **Owner sign-off.** The owner reviews the sheets; the plan's Phase 5
   checklist gets a ticked "baselines reviewed and approved (date)" line.
   Any frame the owner rejects becomes a slice-Y fix item, like Phase 4's
   review batches.

Committed pixel baselines are **not** recommended: font hinting and GPU
raster differ between the three desktop OSes and CI, the spec already pins the
behaviour that matters structurally, and a pixel diff on a glowing, animated
canvas is noise. If the owner wants them anyway, add `toHaveScreenshot` for
the idle and finished frames only, Linux/Chromium, `maxDiffPixelRatio: 0.01`,
animations disabled, baselines committed under `e2e/__screenshots__/`.

---

## 9. Implementation order: slices

### 9.1 How every slice runs

As `07-phase4-pages.md` §9.1. Each slice is one agent in the shared worktree
(`/home/ahmed/orca/workspaces/apiweave/ui-rew`) with this brief as its context.
Agents do **not** commit, stash or push; the orchestrator commits each slice by
its file list after an independent review. Before writing code the agent
reads, in order: §2 (rules), §4 (primitives), its own section(s), and
`docs/plans/ui-rework-plan.md` §5 (invariants). A failure in a file outside the
slice's row is reported, not fixed.

Every slice leaves the app green, from `app/`:

```bash
npm test
npm run typecheck
npm run lint
npm run build:app
npx playwright test e2e/accessibility.spec.ts e2e/node-canvas-visual.spec.ts
```

plus its own unit tests while working (`npx vitest run <paths>`), the e2e
specs in its row, and `graphify update .` from the repo root at the end. The
orchestrator makes one conventional commit per slice
(`feat(ui): …` / `refactor(ui): …` / `fix(ui): …`). Never stage
`docs/.scratch/` or anything under `.omo/`.

Each slice reports these counts for its files:

```bash
grep -c "dark:" <files>                                      # expect 0 on the node layer
grep -nE "rounded(-xs|-sm|-md|-lg|-xl|-2xl)?([^a-z(-]|$)|rounded-\[" <files>   # must print nothing
grep -nE "uppercase|tracking-(wide|wider|widest|\[0\.)" <files>               # must print nothing
grep -nE "backdrop-|blur-|will-change|ResizeObserver|IntersectionObserver" <files>  # must print nothing
grep -rnE "\b(text|bg|border|ring|fill|stroke|outline)-method-|--aw-method-" app/src/components/nodes app/src/components/atoms/flow  # option A: nothing once A and D land (Slice 0 still sees HTTPRequestNode/BrowserNode)
grep -nE "text-\[[0-9]|fontSize:" <files>                    # must print nothing
```

(`<files>` are paths from the repo root, e.g. `app/src/components/nodes/DelayNode.tsx`.
The `dark:` line counts lines, not occurrences; for "expect 0" that is the
same thing. The radius line also matches the word "rounded" in prose — a
comment hit is not a violation, but reword the comment.)

A slice edits **only** the files in its row. If it needs another one, it stops
and asks.

### 9.2 Order

```text
P   capture "before" evidence (orchestrator; no code)
 │
Slice 0   tokens, CSS canvas block, shell + primitives, guards (one agent; nothing else runs)
 │
Wave 1, in parallel:  A  B  C  D  E  F
 │
Slice V   spec extension, review sheets, docs, owner sign-off
 │
Y   fix batch from the owner's review (if any)
```

Slice 0 is large on purpose: once the shell, the field classes, the tokens and
the CSS land, every node already looks ~80% right, and the wave-1 slices are
per-node sweeps that touch shared files only where §9.4 says so. Wave 1 must
not start until Slice 0 is **committed**: every wave-1 slice consumes its
`NodeChip`, `SocketLabel`, `NodeHandle` `label`, `invalid`, `figure`,
`OpenNodeEditorButton` `appearance` and the well field classes.

### 9.3 Slice 0: shell, tokens, primitives (serial, first)

Sections: §2, §4.1–§4.8 and §4.10 (§4.9, the minimap, is Slice F), §5.1
caller edits, §7 "New tests".

Files (paths under `app/src/`):

- `styles/base.css` — §4.1 values and the three new tokens (both blocks; the
  five interface themes inherit through the tint).
- `index.css` — the canvas block only (`:441-811`): §4.10, including the
  socket-label rule (§4.8). Not the group section (`:838-975`, Slice E).
- `components/atoms/flow/BaseNode.tsx` — §4.3 (shell, `invalid`, `handleRight.label`
  forwarding, `restLine` to the strip).
- `components/atoms/flow/NodeRunStrip.tsx` — §4.4.
- `components/atoms/flow/nodeControlClasses.ts` (+ test) — §4.5.
  (`NodeField.tsx` needs no edit: it imports the label class.)
- `components/atoms/flow/ScrollableNodeTextArea.tsx` (+ test) — §4.6. Its only
  consumer outside nodes is `TemplateTextArea` with `scrollable`, used only by
  `HTTPRequestNode.tsx:566`, so the change stays on the canvas.
- `components/atoms/flow/OpenNodeEditorButton.tsx` — §4.7.
- `components/atoms/flow/NodeHandle.tsx` — §4.8 (`label`, comment).
- new `components/atoms/flow/NodeChip.tsx`, `SocketLabel.tsx` (+ tests).
- types: `BaseNodeProps.ts` (drop `tileHue`, `titleExtra`; add `invalid`),
  `TerminalNodeProps.ts` (drop the required `tileHue: string`, `:17`),
  `NodeHandleProps.ts` (`label`, `labelTone`), `NodeHandleConfig.ts`
  (`label`), `NodeRunLine.ts` (`figure`), `NodeRunStripProps.ts`
  (`restLine`), `OpenNodeEditorButtonProps.ts` (`appearance`), new
  `NodeChipProps.ts`, `SocketLabelProps.ts`, `types/index.ts`.
- **`tileHue` caller edits** — delete the prop, nothing else in these files:
  `atoms/flow/TerminalNode.tsx` (preset keys `:16`, `:27`, the destructure
  `:52` and the prop `:68`); `nodes/HTTPRequestNode.tsx` (`:407` *and*
  `:463` — leaving `:407` would be an unused variable and fail lint);
  `nodes/AssertionNode.tsx:367`, `DelayNode.tsx:32`, `MergeNode.tsx:125`,
  `CallWorkflowNode.tsx:367`, `BrowserNode.tsx:58`, `GrpcNode.tsx:43`,
  `SseNode.tsx:21`, `WebsocketNode.tsx:20`.
- tests: `components/__tests__/node-chrome.test.tsx` (including the `tileHue`
  props at `:24`, `:37`, `:41`, `:56`), `atoms/flow/BaseNode.test.tsx`,
  `components/__tests__/node-layer-contrast.test.ts`, new
  `components/__tests__/node-rest-quiet.test.ts`, new
  `components/__tests__/node-perf-budget.test.ts`.

Run: the unit tests above, `edge-motion`, `status-hue`, `design-tokens`,
`theme-contrast`, `dead-tokens`, `index-css`, `WorkflowCanvas.invariants`,
and the wave-1 node tests that exercise the shell
(`nodes/{CallWorkflow,Browser,Grpc,Terminal,Note,Group}Node.test.tsx` — they
must pass untouched); e2e `node-canvas-visual`, `canvas-groups`,
`accessibility`, `template-autocomplete`. The `node-rest-quiet` guard lands
with its pending list (§7); each wave-1 slice removes its own entries, and
Slice V asserts the list is empty.

Expected, temporary, and to be stated in Slice 0's report: the browser
screenshot renders inside a 24px button until Slice D (§4.7); the minimap
frame keeps its inline look until Slice F (§4.10).

### 9.4 Files more than one slice touches

| File | Slices | How it stays safe |
|---|---|---|
| `types/index.ts` | 0 (new `NodeChipProps`, `SocketLabelProps`); no wave-1 slice adds a type as specified | if a wave-1 slice needs one, it stops and asks (§9.1) |
| the 10 node files with a `tileHue` line | 0 (the listed lines only), then A/B/C/D | Slice 0 is committed first |
| `components/__tests__/node-rest-quiet.test.ts` | 0, A–E (each removes its own pending entries), V | one line each; the orchestrator commits slices one at a time, so the edits never meet |
| `index.css` | 0 (canvas block `:441-811`), E (group block `:838-975`) | E after 0; disjoint blocks |
| `components/WorkflowCanvas.tsx` | F only | one named change (§9.5 row F) |
| `app/DESIGN_SYSTEM.md`, `DESIGN.md`, `docs/plans/ui-rework-plan.md` | V only | serial |
| `molecules/ExtractorForm.tsx`, `components/FileUploadSection.tsx`, `molecules/BeautifyButton.tsx` | A only | modal e2e in A's row; `BeautifyButton` also renders in `WorkflowJsonEditor` |
| `molecules/BrowserScreenshot.tsx` | D only | modal e2e + `BrowserScreenshot.test.tsx` in D's row |
| `atoms/TextArea.tsx`, `types/TextAreaProps.ts`, `atoms/atoms.test.tsx` | E only | additive `variant` prop; every other caller keeps the default |
| `components/RunMiniMap.tsx`, `types/RunMiniMapPaint.ts` | F only | the `maskColor` removal and its one caller change together |

Every other file belongs to exactly one slice. `WorkflowCanvas.tsx` beyond row
F, `base.css` beyond Slice 0, `Workspace.tsx` and `MainLayout.tsx` are off
limits (invariants 1–13). The `atoms/flow/` files in Slice 0's list
(`BaseNode`, `NodeRunStrip`, `nodeControlClasses`, `ScrollableNodeTextArea`,
`OpenNodeEditorButton`, `NodeHandle`, `NodeChip`, `SocketLabel`) are Slice 0's
only: a wave-1 slice that finds one wrong reports it rather than editing it.
(`TerminalNode` is C's, `StreamOutputHandle` D's, `NodeBoundary` E's.)

### 9.5 Parallel slices (wave 1)

Paths under `app/src/` unless they start with `e2e/`.

| Slice | Read | Files (exclusive) | Tests / e2e |
|---|---|---|---|
| **A** HTTP | §5.2 | `components/nodes/HTTPRequestNode.tsx`; `components/molecules/{ExtractorForm,BeautifyButton}.tsx`; `components/FileUploadSection.tsx` (none has a unit test of its own); its `node-rest-quiet` pending entry | `components/NodeModal.test.ts`, `node-modal/HTTPRequestConfigPanel.test.tsx` (both must pass unchanged); e2e `template-autocomplete`, `node-modal`, `node-canvas-visual` |
| **B** Assertion | §5.3 | `components/nodes/AssertionNode.tsx` (incl. `BranchHandle` → `NodeHandle` `label`), `components/AssertionEditor.tsx` (no unit tests exist); its pending entry | `atoms/flow/BaseNode.test.tsx` (the `invalid` cases land in 0), `node-modal/AssertionConfigPanel.test.tsx`; e2e `node-canvas-visual`, `accessibility` |
| **C** Flow nodes | §5.1, §5.4–5.6 | `components/atoms/flow/TerminalNode.tsx`, `components/nodes/{Start,End,Delay,Merge,CallWorkflow}Node.tsx`, delete `components/nodes/index.ts` (unused barrel, §1.1), `nodes/{CallWorkflow,Terminal}Node.test.tsx`; its pending entries | `nodes/{CallWorkflow,Terminal}Node.test.tsx`, `node-modal/{Delay,Merge}ConfigPanel.test.tsx`; e2e `node-canvas-visual`, `desktop-smoke` |
| **D** Browser + streams | §5.7, §5.8 | `components/nodes/{Browser,Grpc,Sse,Websocket}Node.tsx`, `components/nodes/BrowserNodeBody.tsx`, `components/atoms/flow/StreamOutputHandle.tsx`, `components/molecules/BrowserScreenshot.tsx`, `nodes/{Browser,Grpc}Node.test.tsx`, `molecules/BrowserScreenshot.test.tsx`; its pending entries | those tests, `utils/grpcStreamEdges.test.ts` (`BrowserOutputPanel` has no unit test); e2e `node-modal`, `node-canvas-visual` |
| **E** Note + frame + failure | §5.9–5.11, §2.7 | `components/nodes/{Note,Group}Node.tsx`, `index.css` (group block `:838-975` only), `components/atoms/flow/NodeBoundary.tsx`, `components/atoms/TextArea.tsx` + `types/TextAreaProps.ts` (`variant="bare"`, §5.9), `nodes/{Note,Group}Node.test.tsx`, `atoms/flow/NodeBoundary.test.tsx`, `atoms/atoms.test.tsx` (one case); its pending entry | those tests; e2e `canvas-groups`, `canvas-undo` |
| **F** Edges + fixtures + minimap | §6, §4.9 | `components/CustomEdge.tsx` + `CustomEdge.test.ts`, `components/organisms/CanvasToolbar.tsx`, `components/molecules/RunFollowPill.tsx`, `components/AddNodesPanel.tsx`, `components/atoms/EmptyCanvasHint.tsx` (+ their tests), new `utils/minimapPaint.ts` + `utils/minimapPaint.test.ts`, `components/RunMiniMap.tsx`, `types/RunMiniMapPaint.ts` (drop `maskColor`), new `components/__tests__/RunMiniMap.test.tsx`, `components/WorkflowCanvas.tsx` (**only**: import `minimapNodeColor`/`minimapNodeStroke` and pass them in `paint`, delete `getNodeColor`/`getNodeStrokeColor` (`:1881-1908`) and the `maskColor` entry (`:2223-2225`), and reduce `miniMapStyle` (`:243-250`) to width, height and margin) | `CustomEdge.test.ts`, `edge-motion.test.ts`, `AddNodesPanel.test.tsx`, `organisms/__tests__/CanvasToolbar*.test.tsx`, `organisms/CanvasToolbar.test.ts`, `atoms/EmptyCanvasHint.test.tsx`, `utils/__tests__/minimapView.test.ts`, `WorkflowCanvas.invariants.test.ts`, `WorkflowCanvas.nodeMenu.test.tsx`; e2e `node-canvas-visual`, `desktop-smoke`, `canvas-undo`, `tutorial`, `accessibility` |

Slice F notes: the minimap frame material comes from Slice 0's CSS, so F only
trims the inline style. `darkMode` stays bound after the `maskColor` branch
goes: `darkModeRef` (`WorkflowCanvas.tsx:305-308`) still reads it. (That ref
is written but never read — dead code, but not F's named change; leave it and
mention it in the report.) Is touching `WorkflowCanvas.tsx` safe? Yes, as
scoped: the minimap callbacks are `useCallback`s with no dependencies that
feed only `RunMiniMap`, the inline style object is module-scope, and nothing
on the change's path touches autosave, the run camera, node state or the
`nodeTypes` registry; `WorkflowCanvas.invariants.test.ts` and the three canvas
e2e specs in the row cover the rest.

### 9.6 Slice V: baselines, docs, sign-off (last)

- `e2e/node-canvas-visual.spec.ts` — §8 step 3.
- `components/__tests__/node-rest-quiet.test.ts` — the pending list is empty.
- Docs. **These are rule changes, not descriptions** — each one reverses a
  sentence `DESIGN.md` states today, and lands only with the owner's §10
  answer:
  - §5 Nodes: delete "**Kind colour** is drawn twice: a 12% tint on the icon
    tile and a 3px cap on the slab's top edge" (`DESIGN.md:485-486`, Q1) and
    replace it with "Kind is told by shape, glyph and words; the tile is a
    neutral key in a well; no kind hue at rest". "Default flat" stays; add
    "idle shows no status glyph" (Q2), "⋯ appears on hover, focus, selection
    or an open menu" (Q3), the lit slab with no drop (Q4), the
    full-strength selection ring (Q17).
  - §4 Node Layer Vocabulary: "Node Raised … inner top highlight plus a soft
    drop" → the lit edge plus a 1–2px contact shadow (Q4).
  - §5 Connections: "idle hairline" → "idle stroke in `--aw-edge-idle`, 3:1
    on the canvas ground" (Q6); the delete key; socket labels on both stream
    outputs. The "insert `+`" midpoint affordance stays documented as not yet
    built (out of scope).
  - §2 Named Rules, Status-Only Saturation: add "on the canvas, method hues
    are not used at rest (they are words); status hues appear only for run
    state, outcome chips and the assertion sockets" (Q1).
  - §5 Radius / §6 "(and the node family)": the node family is now 14 / 6 /
    6 / 3 (Q9).
  - §7: add "kind is told by glyph and words"; nothing else changes.
  - the migration banner; `app/DESIGN_SYSTEM.md` rows (`BaseNode`,
    `NodeChip`, `SocketLabel`, `NodeHandle`, `OpenNodeEditorButton`,
    `TextArea` `variant`, node tokens incl. `--aw-node-wash` /
    `--aw-edge-idle`, `shadow-node-raised`, minimap);
    `docs/plans/ui-rework-plan.md` §4 "What Phase 5 changed" and §6 ticks
    (including the `ScrollableNodeTextArea` follow-up, now done).
- §8 steps 4–5 (orchestrator + owner).

### 9.6b Slice Y candidates (from the wave-1 reviews)

Collected for the fix batch after the owner's review; each needs a fix or
an explicit "leave it".

- `RunFollowPill.tsx:22`: `hover:bg-surface-overlay` equals the float in
  dark themes, so hover does nothing; `surface-hover` is translucent over
  the canvas — layer the hover tint over the float instead. — done `cd8eb8c8`.
- Selected edges have no style of their own (`CustomEdge` ignores
  `selected`; no `.react-flow__edge.selected` rule) — predates Phase 5. — done
  `cd8eb8c8`.
- The edge delete key reveals only when the pointer is over the key's own
  spot at the midpoint, not anywhere along the edge — predates Phase 5. — done
  `cd8eb8c8`.
- `index.css:~566` comment still says Slice F trims the minimap's inline
  style (done); `WorkflowCanvas.tsx` `darkModeRef` is written, never read. —
  done `cd8eb8c8`.
- `--aw-status-running` resolves to the dark amber `rgb(250,204,21)` in
  Catppuccin Mocha too — check it is the intended per-theme value. — left: by
  design; each flavour's yellow is its warning (`cd8eb8c8`).
- Rest line: §4 asks for the first word in mono ink weight 500; the rest
  line uses secondary ink without weight 500. — done `69568933`.
- Note: the title sits ~20px right of the body text (after the glyph); the
  dashed edge is faint in dark-family themes (matches the spec's alpha). —
  done `cd8eb8c8` (one text edge); the dashed edge keeps the spec's alpha.

Owner answers (2026-12-02):

- Assertion chip when any assertion failed reads **"N failed"** (error
  tone); a full pass keeps "2/2" (success). Slice Y, `AssertionNode.tsx`. —
  done `6d0912f9`.
- **After Phase 5, a separate task:** nothing ever sets
  `data.assertionStats` (searched src, core, shared, electron; since
  `7516d56f`), so the outcome chip, per-row Passed/Failed and the
  "N passed / N failed" line never appear in a real run. Wire the run's
  assertion results to the node (core/runner + run polling), with tests;
  its own commit and review. — done: the runner already recorded them in
  `RunResult.assertions`, which the run hydration puts on
  `data.executionResult`; the node reads them there (§5.3) and
  `assertionStats` is deleted.

Slice B review leftovers (Y):

- The editor's source options drop the "(prev.*)" suffix the add form uses —
  done `6d0912f9` (both render `ASSERTION_SOURCES`).
- The editor shows a path field for the `status` source — done `6d0912f9`.
- Row keys are built from content (two identical assertions collide) — done
  `6d0912f9` (rows key by index).
- `NodeField` (Slice 0) doesn't link its error to its field — done `69568933`.
- Fields nested in the add-form well are faint in dark themes — done
  `cd8eb8c8`.
- Pass/Fail labels sit over the expanded form's right edge on hover — done
  `cda18993` (labels reveal on the socket, not the node).

Slice C review leftovers (Y):

- `NodeRunLine` (Slice 0/0b) can only emphasise its first part, so "verb,
  then figure" (the spec's "waits 1.5s") is unreachable — Delay now reads
  "1.5s delay"; and prose such as Merge's "Waits for all branches" always
  renders mono. Add an argument-figure or prose option. — done `69568933`.
- `MergeNode.tsx:~177` (predates Phase 5): a failed merge still opens the
  "Merged branches" box when expanded — show it only when `mergedCount !==
  undefined`. — done `69568933`.
- Repeated text: a failed Call workflow says "Sub-workflow failed: 1 of 12
  nodes failed" and "12 nodes, 1 failed"; Merge repeats its branch count in
  the run strip, metrics and chip (both predate Phase 5). — done `69568933`
  (Merge), `6d0912f9` (Call workflow).

Slice D review leftovers (Y):

- After closing the fullscreen screenshot viewer with Escape, focus lands on
  the editor's "Node name" field instead of the "View the screenshot full
  size" button — `Modal`'s nested-dialog focus return (not D's code). — done
  `cd8eb8c8` (the modal restores its opener after the leave transition).
- With two chips, the browser node's title truncates to "Open c…" at 100%
  zoom (predates Phase 5). — left: intended; the title gives way before chips
  (`69568933`).
- SSE/WebSocket metrics repeat the count ("3 · 1.8s") after the "3 events"
  result line (predates Phase 5). — done `6d0912f9`.

Slice A review leftovers (Y):

- The HTTP title collapses to "G." when the header is busy ("Check the
  API" + `3x` + status + ⋯): `BaseNode`'s title is `flex-1 truncate` with no
  minimum — give the title a minimum width or make the warning chip
  icon-only when space is short. — done `69568933` (56px title basis) and
  `6d0912f9` (icon-only warning button).
- Tutorials still use the old copy: `constants/tutorials/organize.ts`
  ("Check API badge", ~:344–369) and `requestsAndData.ts:~66` ("Path
  Variables"). — done `6d0912f9`.
- `BeautifyButton` went `sm` → `xs` for every caller (modal JSON body
  header, `WorkflowJsonEditor` footer); add a `size` prop so chrome keeps
  30px. — done `6d0912f9` (`sm` default, `xs` in the node).
- Schema popover: a mouse click first opens it (hover/focus) then toggles it
  closed — same as before Phase 5. — done `6d0912f9` (hover-then-click keeps
  it open); `073fa055` stops Escape reopening it.

Slice V review leftovers (Y):

- §8 step 3's "no idle node has a status glyph" has no e2e assertion: the
  glyph has no DOM hook. Add `data-node-affordance` in `BaseNode.tsx:~354`
  and assert none exists on an idle canvas (`BaseNode.test.tsx` covers it
  meanwhile). — done `69568933`; e2e `cd8eb8c8`.
- `app/DESIGN_SYSTEM.md:~232-233` still lists `shadow-node-hover` and
  `shadow-node-selected`; nothing in `src` uses either. — done `cd8eb8c8`.

Owner sign-off (2026-12-02): the direction stands, from the sheets in
`.omo/evidence/node-redesign/signoff/` (`overview.png`, `grid/`, `pairs/`,
`NOTES.md`). Every new problem from the sheet review goes into Y:

- N1: in OLED and the three Catppuccin themes, nodes inside a frame lose
  their fill (the frame's 5% tint lifts the sunken ground to the slab's
  value). — done `cd8eb8c8` (per-theme wash); border tint `cd768c6e`.
- N2: after an assertion passes, the edge leaving its Fail socket to the
  skipped branch is painted as traversed (edges take the source node's
  status regardless of socket) — predates Phase 5. — done `cd8eb8c8`.
- N3: type chips (gRPC, Web, SSE, WS) sit at the header's right end while
  metadata chips sit after the title — one place for both. — done `69568933`.
- N4: a finished HTTP node repeats its status code in the metrics
  ("200 OK" then "200 · — · —") — predates Phase 5. — done `6d0912f9`.
- N5: a failed SSE node shows its idle line and no reason — check the
  mock's error field against the node first. — done `6d0912f9` (and
  WebSocket/gRPC).
- N6: a selected note shows the textarea resize grip. — done `cd8eb8c8`.
- N7: the expanded HTTP URL wraps mid-word ("auth/l | ogin"). — done
  `6d0912f9` (own row, no split token) and `073fa055` (no hidden tail).
- N8: a selected frame's top border runs through the ungroup glyph. — done
  `cd8eb8c8`.
- N9: the browser node grows with its locator text with no maximum width
  and overlaps the next node in the fixture. — done `6d0912f9` (288px cap).

Y is split by file ownership so three slices can run at once:

- **Y1 (node primitives):** `atoms/flow/` (`BaseNode`, `NodeRunLineText`,
  `NodeRunStrip`, `NodeField`) and `DelayNode`, `MergeNode`, `TerminalNode`.
  Rest-line first word mono 500 ink; an argument-figure option ("waits
  1.5s") and a prose option (Merge/End sentences not mono); title minimum
  width (HTTP "G.", browser "Open c…"); one chip place (N3);
  `data-node-affordance` on the status glyph; `NodeField` links its error;
  Merge's failed box and repeated count.
- **Y2 (node fixes):** `AssertionNode`/`AssertionEditor`, `HTTPRequestNode`,
  `CallWorkflowNode`, `SseNode`, `WebsocketNode`, `BrowserNode(Body)`,
  `BeautifyButton`, tutorials. "N failed" chip; the B, A, C and D leftovers
  on those files; N4, N5, N7, N9.
- **Y3 (canvas, theme, docs):** `index.css`, `base.css`, `CustomEdge` and
  edge run-state, `GroupNode`, `NoteNode`, `RunFollowPill`,
  `WorkflowCanvas`, `nodeControlClasses`, `Modal`, `e2e/`, `DESIGN.md`,
  `DESIGN_SYSTEM.md`, the plan. N1, N2, N6, N8; selected edge style; delete
  key reveal along the edge; RunFollowPill hover; `darkModeRef`;
  Catppuccin running amber; note title offset; faint nested wells in dark;
  Modal nested focus return; stale shadow rows; the e2e assertion for
  `data-node-affordance`; docs for Y1 and Y2.

Y3 closed (2026-12-02): N1 (per-theme `--aw-group-wash`, 2% in OLED and the
three Catppuccin themes; slab now clears the frame interior in all seven
themes), N2 (an assertion's untaken branch stays dashed: the edge reads its
socket against the source's outcome, because the runner never marks an
untaken branch's target), N6 (note body
auto-resizes, no grip), N8 (ungroup glyph on its own key plate); selected-edge
ink; delete key revealed anywhere on the edge; run-follow hover; `darkModeRef`
removed; note title/body alignment; nested-field plate in dark; nested-modal
focus return with tests; `data-node-affordance` and the N1/N2 e2e assertions;
stale `shadow-node-hover`/`shadow-node-selected` rows removed. Catppuccin
`--aw-status-running` stays the chrome amber: each flavour's yellow *is* its
`--aw-status-warning` here, and running must never share a warning's swatch.
Y4 (`cd768c6e`) carries the frame's tint in the dashed border in OLED and
Catppuccin; Y5 (`073fa055`) the schema popover, long URLs and the hidden 0ms
on failure. The docs for Y1, Y2, Y4 and Y5 land in the Phase 5 close-out docs
commit; Y is complete (2026-12-02).

Left open after Y (owner-accepted or out of scope):

- Catppuccin's running amber is shared with the chrome, by design: each
  flavour's yellow is its warning, and running must differ from warning.
- ~~The run's assertion results are not wired to `data.assertionStats`.~~
  Done after Phase 5: the node reads `executionResult.assertions` (§5.3).
- Headless UI hands focus to the first dialog's opener when one dialog closes
  straight into another; it predates Phase 5.
- The `.omo` before/after harness emits `run.completed` where the app listens
  for `run.finished`; the harness is not shipped.
- The browser title shortens ("Open c…") beside two chips, which is intended:
  the title gives way before the chips.

### 9.7 Risks that remain

- **Shared worktree, parallel wave.** Six agents edit and run `npm test` /
  Playwright in one tree. A red test caused by another slice's half-finished
  file is reported, not fixed (§9.1); the orchestrator re-runs the gates on
  each committed state. Evidence frames in `after/` are overwritten by
  whichever slice ran last (§8 step 2).
- **Node geometry moves.** Removing the rest hairline, the 3px cap and the
  idle glyph, and moving labels to 500 weight change node heights and widths
  by a few pixels. Positions are persisted, sizes are measured, so nothing
  breaks, but saved layouts look slightly tighter and frames sized around
  their members may have more slack. The e2e edge-gap test is the guard on
  edge attachment.
- **Edge contrast numbers are first guesses.** `--aw-a-edge` 0.48 / 0.40 sit
  right at 3:1 by hand calculation on the sunken grounds (Mocha is the
  tightest); the contrast test decides, and a per-theme `--aw-a-edge` is the
  sanctioned fix.
- **Hidden ⋯ and axe.** An `opacity: 0` focusable button is fine for WCAG
  (it appears on focus), but if axe's `color-contrast` rule ever samples it,
  `accessibility.spec.ts:134` fails; the fix is to keep it at `opacity-0`
  rather than switch to `visibility`.
- **Phase V footage** must be re-shot after Phase 5 (§2.8).

---

## 10. Owner questions

Each has a recommendation; the slices assume it.

**Answered by the owner on 2026-12-02: the recommendation, for every
question Q1–Q17** (Q1 A neutral; Q2 yes; Q3 ⋯ hidden at rest, chevron kept;
Q4 lit + contact, no rest hairline; Q5 drop success wash only; Q6 yes; Q7
flat; Q8 keep the six tints, neutral chrome; Q9 yes; Q10 sunken; Q11
secondary; Q12 yes; Q13 evidence + sign-off; Q14 three themes; Q15 later;
Q16 in Phase 5, state-only minimap; Q17 full).

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | **How does a node show its kind at rest?** Today a 3px cap + tinted tile in status/method hues (GET green, DELETE red, PUT/delay amber, Start green). | **A** neutral: glyph in a well tile, kind in words, no cap. **B** A, plus the HTTP method word in its method colour (11px). **C** keep caps and tiles. | **A.** It is the only option where an idle canvas carries no outcome colour, which is §7's whole point; B is acceptable if method colour is wanted for scanning. C contradicts §7 and the run states (a running GET is amber-under-green). |
| Q2 | Drop the hollow idle glyph? | yes / no | **Yes.** The absence of a glyph is the idle state; the slab keeps `aria-label="Node status: Idle"`. |
| Q3 | Header ⋯ only on hover, focus, selection or open menu? | yes / no / also hide the chevron | **Yes for ⋯; keep the chevron always.** ⋯ stays in the tab order and right-click still opens the menu. Hiding the chevron would hide the only visible way to expand. |
| Q4 | Node material: lit slab without the blurred drop, and no hairline under the header at rest (§4.3)? | lit + 1–2px contact / keep the drop | **Lit + contact, no rest hairline.** Binary elevation, cheaper raster on a 130-node canvas while zooming, and closer to the chrome. Nodes are separated from the canvas by the lit edge and the sunken ground. Trade-off: nodes look flatter; in light, where sunken = surface, the only separation is a 7.5% ring plus a 2px contact shadow on `#f2f2ef`. |
| Q5 | Light theme: drop the success wash so passed nodes settle like dark? | drop success only / drop all washes / keep | **Drop success only.** Running, error and warning keep their 6% wash in light (luminance glow is invisible on white); a finished light canvas then lights only what failed. |
| Q6 | Idle edges to a 3:1 stroke (`--aw-edge-idle`)? | yes / keep the 11–13% hairline | **Yes.** Connections are the graph; today they vanish at fit view. The stroke stays 1px and neutral; run colour still wins. |
| Q7 | Note: flat dashed plate instead of the tilted sticky note? | flat / keep skeuomorphic / flat with a tint | **Flat.** The sticky note borrows the warning hue, uppercase tracking and four decorative layers; "dashed means metadata" gives notes a clear, quiet identity. |
| Q8 | Frames: keep the six user tints? | keep, neutral chrome / restrict to non-status hues / neutral only | **Keep the six, neutral chrome.** The tint is the user's label (persisted by name in `config.color`), not a status; the pill, swatch strip and resize handles go neutral. Trade-off: three of the six are the success/warning/error hues, so a green or rose frame still sits next to run colours. Restricting needs no migration — `GroupNode.tsx:39-43` already renders an unknown name as `slate` — but every existing green/amber/rose frame would silently turn grey, which is a visible loss of user data. |
| Q9 | Node radius family onto the chrome steps (tile/control 8→6, chip 6→3; slab stays 14)? | yes / no | **Yes.** Four radii in the whole app again, with the node slab as the one 14px family member. Trade-off: tiles, in-node fields and chips look visibly squarer inside a still-round 14px slab. |
| Q10 | Canvas ground `--aw-surface-sunken` (as DESIGN.md says) instead of `--aw-surface` in dark themes? | sunken / surface | **Sunken.** It is what the canvas root already paints (`WorkflowCanvas.tsx:2082`); one CSS rule hides it. Light and OLED are identical; dark (`#0c0d0f` → `#08090a`) and Mono barely move. Trade-off: the three Catppuccin themes drop a full step (Mocha `#1e1e2e` → `#11111b`) and their nodes flip from darker-than-ground to lighter-than-ground — the biggest visible change in this brief for Catppuccin users, so look at the Mocha frames before answering. |
| Q11 | The add-node "+" stops being an accent-filled button? | secondary plate / keep accent | **Secondary.** Run is the one primary in the canvas view; a green "+" is also the only green on an idle canvas once Q1 lands. |
| Q12 | Restyle the canvas fixtures (toolbar, Controls, minimap frame, run-follow pill, add-node stack) as floats in Phase 5? | yes / leave for later | **Yes.** They are the last pre-rework chrome on the canvas route (`rounded-xs`, borders, `shadow-node`, `dark:`), and they would sit next to restyled nodes. Behaviour and geometry (`CanvasChrome.ts`) unchanged. |
| Q13 | Visual baselines: evidence frames + side-by-side review + sign-off, no committed pixel diffs? | evidence / `toHaveScreenshot` / both | **Evidence + sign-off** (§8), with new computed-style assertions for the bugs found here. |
| Q14 | Themes in the e2e spec: light, dark, catppuccin-mocha (all seven only in the review sheet)? | 3 / 7 / 2 | **3.** Mocha covers the interface-theme path (tint-derived materials) at a third of seven's runtime. |
| Q15 | A low-zoom level of detail (hide rest lines/chips below ~50%) in Phase 5? | now / later / never | **Later.** Doable CSS-only off a root attribute the canvas writes on move, but it is a behaviour change with its own testing; not needed for the materials. |
| Q16 | Fix the two bugs found here (minimap colours never paint; square wrapper plates in dark) inside Phase 5 rather than as separate fixes first? And when the minimap paints at all, should it show run state only (no per-type hues)? | in Phase 5 / separate `fix:` commits first; state-only / per-type as `getNodeColor` intended | **In Phase 5 (wrapper plates in Slice 0, minimap in Slice F), state-only.** Both are small and both change the evidence frames. Trade-off: fixing the minimap makes colour appear there for the first time ever; `getNodeColor`'s per-type hues (end red, assertion green, delay/note amber) would repeat finding 1 at overview scale, so state-only is the only answer consistent with Q1. |
| Q17 | Selection ring at full strength (`--aw-glow-select` 60% → 100% of `--aw-select`)? | full / keep 60% / 60% if it passes 3:1 | **Full.** It is the only thing that changes on a selected node, and 60% is untested against 3:1 on the sunken ground. Trade-off: a selected node reads louder, and a selected running node shows a near-white ring around its amber glow; still neutral, never green. |

### Deliberately out of scope

- Behaviour: autosave, run choreography and its timings, the run camera,
  `onlyRenderVisibleElements`, keyboard shortcuts, node menus, grouping logic.
- New features: the edge midpoint "+" insert that DESIGN.md §5 mentions (only
  delete exists), node search highlighting, LOD (Q15).
- The node modal (Phase 4 did it) and the palette (`NodePalette*`, chrome).

---

## 11. Checklist (copy into `ui-rework-plan.md` §6 Phase 5 when starting)

- [x] P: "before" evidence captured (`.omo/evidence/node-redesign/before/`, `before-full/` × 7 themes; 196 frames at `fb1e0662`).
- [x] Owner answered §10 (Q1–Q17).
- [x] Slice 0: tokens (lit slab, node radii, `--aw-node-wash`, `--aw-edge-idle`, full-strength select ring), canvas CSS (one wrapper reset, dark ground override deleted, edge baseline, scoped node focus outline, socket-label reveal, float Controls/minimap frame), `BaseNode` shell (no cap, neutral tile, no idle glyph, ⋯ on hover/focus, `invalid`, `handleRight.label`), `NodeRunStrip` (figures, rest-line fallback, well rail), wells for node fields, `ScrollableNodeTextArea` focus ring, `OpenNodeEditorButton` (`button`/`frame`), `NodeHandle` `label`, `NodeChip`, `SocketLabel`, `tileHue` removed from every caller, guards `node-rest-quiet` (with pending list) and `node-perf-budget`.
- [x] 0b: foundation review fixes (⋯ fades on its own wrapper, labels open inward, finished run lines fall back to the rest line with figures).
- [x] A: HTTP node (+ ExtractorForm, FileUploadSection, BeautifyButton).
- [x] B: Assertion node (+ AssertionEditor, `BranchHandle` labels via `NodeHandle`).
- [x] C: Start/End, Delay, Merge (no fake select), Call workflow; unused `nodes/index.ts` deleted.
- [x] D: Browser (+ BrowserScreenshot, screenshot `appearance="frame"`), gRPC, SSE, WebSocket, both stream socket labels.
- [x] E: Note (flat, `TextArea variant="bare"`), frame (neutral chrome), failure tile.
- [x] F: Edges (idle token, delete key), toolbar, run-follow pill, add-node stack + palette popover, empty hint, minimap (`minimapPaint`, inline-style paint, no `maskColor`, `WorkflowCanvas` wiring).
- [x] V: spec extended (3 themes, second fixture, computed-style assertions); pending list empty; docs.
- [x] V: review sheets; **owner sign-off on the frames** (2026-12-02).
- [x] Y: fix batch from the owner's review (Y1–Y5; `69568933`, `6d0912f9`,
      `cd8eb8c8`, `cd768c6e`, `073fa055`).
- [x] `dark:` in `components/nodes/` + `components/atoms/flow/` + `CustomEdge.tsx`: 112 → 0.
- [x] Invariants 1, 6, 7, 8, 11, 12, 13 re-checked; full `npm test`, `typecheck`, `lint`, `build:app`, full Playwright suite green — a clean detached worktree at `073fa055`: every Phase 5 code commit typechecked; at that commit `typecheck`, `lint` and `build:app` pass and `npm test` passes 492 files (6,509 tests, 3 skipped); the Y5 review ran the full Playwright suite there: 91 passed.
- [x] `graphify update .` (after `073fa055`).
- [x] Pushed (`fb1e0662..a550cb05`).
- [x] Follow-up: the run's assertion results reach the Assertion node
      (`executionResult.assertions`; `assertionStats` deleted).
