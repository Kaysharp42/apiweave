# Gap report: features vs docs vs tutorials

> Audit of `main` at `c3fb77a4` (v1.4.2), 2026-12-13. Three read-only passes:
>
> 1. Every user-facing feature, inventoried from the code with its exact labels.
> 2. Every page under `docs/` (except `plans/` and `.scratch/`) plus the root README, checked against the code.
> 3. All 35 tutorial lessons, checked against the code.
>
> File references point at the code as it was audited. This is a working plan, not a user doc.

## 1. Summary

- **Six lessons say a shipped feature doesn't exist.** This is the worst finding, because the tutorial actively steers users away from working features.
  - Rerun failed branches / Run from here (`firstSteps.ts:84`, `debugAndObserve.ts:41`)
  - Project runs (`organize.ts:164,169,195`)
  - Switch branch (`versionHistory.ts:345`)
  - Opening a non-default branch (`versionHistory.ts:426`)
  - Moving a secret between scopes (`requestsAndData.ts:513`)
- **The pre-run missing-inputs check is missing from the user docs.** The app, MCP and CLI all refuse a run whose `env.*`/`secrets.*` can't resolve, and they show the "Missing environment variables and secrets" dialog. Five pages still say the placeholder "stays as literal text": `placeholders.md`, `concepts.md`, `first-workflow.md`, `variables-and-extractors.md`, `environments-and-secrets.md`.
- **Leftovers from the UI rework:**
  - "History" for what is now the **Runs** tab, in 6 docs and 3 lessons.
  - Title Case labels ("Add Nodes", "New Workflow", "Saved Presets", "Base Environment", "Swagger Doc URL") in about 10 docs.
  - A "project settings page" that doesn't exist.
  - "Resolved secrets", which is now **Secrets used**.
  - "Follow run", which is now **Resume follow**.
- **One factual error.** `node-presets.md` says presets never leave the machine. They are in the workspace repository and sync through git.
- **About 15 areas have no page.** These include themes/Appearance, the app shell (sidebar, status bar, tabs, right panel, empty state), the command palette, workspaces, the Runs tab, Note/Frame, Settings › Canvas/Background/About, the Import to add nodes HAR/cURL/WSDL tabs, and the missing-inputs dialog.
- **No lesson** covers: scripting, network, data-driven runs, Postman import, OAuth/SigV4/Digest/JWT auth, retry/polling, env-variable import, workflow version history, agent Set folder, `/apiweave:e2e`, agent-run approval, tray/open at login, or About.
- **No media anywhere.** No page has an image, GIF or clip. `docs/.template.md` forbids them, and D1 lifts that rule.
- **No broken internal links or anchors** across 35 files.

## 2. Contradictions between pages

| Topic | Page A | Page B | Truth |
|---|---|---|---|
| Presets and git | `node-presets.md`: machine-only | `concepts.md`, `git-workflows.md`: in the repo | In the repo (`presets/<slug>--<id>.json`) |
| First launch | `docs/README.md`: "opens straight into the canvas" | `installation.md`: "workflows list" | Workspace empty state (New workflow / Open from git… / Recent workflows / Start tutorial) |
| Placeholder namespaces | `variables-and-extractors.md`, `concepts.md`: four | `placeholders.md`: five | Five (`data.*` included) |
| gRPC outputs | `workflows-and-nodes.md:263`: one output | same page L239/259: Ready + Complete | Unary: one; server streaming: Ready + Complete |
| Tutorial search | `tutorials.md`: "sse" matches 1 lesson | substring search | Matches many lessons ("assertion", "passes"); replace the example |

## 3. Page-level fixes (docs)

| Page | Fix |
|---|---|
| `README.md` (root) | Rewritten in stack R. Meanwhile: "notes and groups" → Note and Frame |
| `docs/README.md` | Empty-state launch; 9 reference pages (add Node Editor Internals); add Scripting, Data-Driven Runs, Network, Postman and the new pages to the lists |
| `getting-started/README.md` | "the renderer environment variables": there are none |
| `getting-started/installation.md` | Update banner states (Download update / View release / Later); Settings row dot; reports from the Runs tab; "Regenerate token…"; empty-state launch; About and the data folder |
| `getting-started/concepts.md` | Node kind names from `NodeKinds.ts`; Note and Frame entries; Runs tab under Run; missing-inputs check; Environments/Secrets are under Settings |
| `getting-started/first-workflow.md` | New workflow; Add nodes → "GET request" in "HTTP requests"; open the editor by double-click / ⋯; secrets via **Add workspace secret** (no scope picker); details card fields; "No environment"; Save/Ctrl+S, status bar, Runs tab |
| `features/tutorials.md` | Search example; "Follow along again"; lesson counts after stack D adds lessons |
| `features/workflows-and-nodes.md` | **Split** (see §5, D5). Fix: Add nodes / Saved presets; "Import to add nodes" with its WSDL tab; gRPC handles; "Accept snapshot #N"; Merge labels (Wait for all / Wait for any / First completes / Conditional), checking the runner's `first`; the full toolbar and ⋯ More actions; Refresh from OpenAPI spec; Version history icon; Ctrl+J "Toggle JSON editor"; missing-inputs troubleshooting. Add: quick-add menu, Note, Frame, per-kind editor tabs, tab bar menu, command palette list |
| `features/browser-steps.md` | Add nodes; Runs tab; duplicate bullet L379/380; verify "Automatic" / "not found" labels |
| `features/coding-agents.md` | Add: Prompt flag field, Remove for custom agents, code-map card |
| `features/data-driven-runs.md` | History → Runs tab (L15, L62, L86) |
| `features/load-runs.md` | History → Runs tab (L22, L28) |
| `features/node-presets.md` | **Presets travel with git**; Saved presets / Add nodes; all palette sections; click-to-add; preset kinds include WebSocket, gRPC, Browser |
| `features/projects.md` | **Rewrite the UI parts:** New project → Projects dialog; project page (title-row Environment + Run project, Latest run / Run history cards, Workflows card); Manage workflows dialog (eye toggle, Continue/Stop); Add workflow…; Open run → Runs tab; export from the sidebar row menu; Import menu items; Move to workspace…, Rename… |
| `features/environments-and-secrets.md` | Sentence-case labels; secrets details card fields; environment-scoped secrets via the editor's Secrets › Manage; Duplicate and Move to another workspace; Duplicate to another scope; default environment; delete confirm; missing-inputs check |
| `features/mcp-integration.md` | "Accept snapshot #N" in the node editor output; Add nodes |
| `features/swagger-import.md` | Swagger doc URL; Add nodes; Refresh from OpenAPI spec (and when it shows); drift icon "Check the API"; Import to add nodes / Add to nodes; Sanitize sensitive headers; verify the quoted errors; Settings › Environments; add the HAR, cURL and WSDL tabs |
| `features/variables-and-extractors.md` | Five namespaces; right panel Variables / Functions / Runs; missing-inputs check; link to provenance |
| `features/visualization-and-debugging.md` | Resume follow; Secrets used; reports in the Latest run card and run view header; History → Runs; drop the "What's new" framing; add the run view header actions, the live "Waiting for the first node…" message, and row-click framing |
| `guides/ci.md` | Workflow export is the sidebar row **Export…**; `.aweproject` comes from the project row, not the page |
| `guides/git-workflows.md` | Sidebar footer order (Tutorials, theme, version, accounts) |
| `reference/architecture.md` | Right panel tabs; Environments/Secrets are Settings pages; Resume follow; themes and pre-paint |
| `reference/node-editor.md` | Add `NodeTypeBar.tsx` |
| `reference/api.md` | Add `browser.*` and `grpc.*` groups, `workspaces.map`, environment `duplicate`/`moveToWorkspace`, the workflow/project `moveToWorkspace` handlers |
| `reference/environment-variables.md` | Version shown in the sidebar footer / About; add `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `OPENCODE_CONFIG_DIR`, `APPDATA`/`LOCALAPPDATA` |
| `reference/placeholders.md` | Rewrite missing-value behaviour for `env.*`/`secrets.*` (refused before the run); `variables.*`/`prev.*` unchanged |
| `reference/dynamic-functions.md` | Mention the right panel's Functions tab |
| `reference/known-limitations.md` | Add nodes; Accept snapshot #N |

## 4. Lesson fixes (tutorials)

| Lesson | Fix |
|---|---|
| `first-workflow` | Remove "no resume-from-failure" (L84); "written to History" → Runs (L91) |
| `canvas` | Command palette list (Show runs; no focus mode; Open tutorials, Keyboard shortcuts); Node editor shortcut group; palette sections include gRPC and Browser (L49, L247) |
| `workspaces` | "Move to workspace…"; add moving environments, secrets and projects between workspaces |
| `http-requests` | Auth list includes OAuth 2.0, AWS Signature V4, Digest, JWT Bearer |
| `environments` | Base environment; Swagger doc URL; add Import variables… / Export .env |
| `secrets` | Add workspace secret (no scope choice); environment secrets via Secrets › Manage; details card; secrets can be moved and duplicated; Secrets used |
| `delay-merge` | Random jitter |
| `call-workflow` | History → the call node's link opens the target's Runs tab |
| `runs-history` | Remove "not wired" (L41); teach Rerun failed branches, Run from here / Run from <node>, Export JUnit XML / HTML report, Delete run…, Clear history |
| `visual-debugging` | Secrets used |
| `load-runs` | History → Runs tab |
| `presets` | Preset kinds include WebSocket, gRPC call, Browser step |
| `projects` | **Rewrite:** project runs exist (Run project, environment picker, run cards, reports); Enabled and Continue/Stop act on runs |
| `import-export` | Import is the sidebar header's Import › Workflow; "AI prompt" |
| `openapi` | Canvas Import is "Import to add nodes" (Sanitize secrets, Add to nodes); Preview, tags and server URL belong to the sidebar's Import › OpenAPI |
| `curl-har` | Tabs OpenAPI, HAR, cURL, WSDL; "cURL commands"; the canvas panel has no preview (the sidebar dialogs do) |
| `git-remote` | Branch chooser on connect; **Switch branch…** |
| `git-open` | **Choose branch…** |
| `git-track` | "Stop tracking…" |
| `embedded-agents` | Add custom agent (fields); toolbar button is Set folder → agent name + Agent options; Resume this session; folder first |
| `settings`, `updates`, `git-*` | Settings is a sidebar nav row (a rail only when collapsed) |

**New lessons** (each meets the curriculum rules: ≥5 steps, ≥1 troubleshooting entry, an example):

| Chapter | New lesson | Doc |
|---|---|---|
| Requests and data | Auth: OAuth 2.0, AWS SigV4, Digest and JWT | `features/http-requests.md` (new, D5) |
| Requests and data | Retries, polling and the cookie jar | `features/http-requests.md` |
| Requests and data | Scripts before and after a request | `features/scripting.md` |
| Debug and observe | Run with data (CSV/JSON) | `features/data-driven-runs.md` |
| Debug and observe | Workflow version history (restore) | `features/workflows-and-nodes.md` |
| Organize and reuse | Import a Postman collection | `guides/migrating-from-postman.md` |
| Agents | Test with `/apiweave:e2e` (and author_assertions) | `features/mcp-integration.md` |
| Agents | Approve an agent's run (secrets, remembered approvals, token) | `features/mcp-integration.md` |
| App | Network: proxy, CAs and client certificates | `features/network.md` |
| App | Appearance and themes | `features/appearance.md` (new) |
| App | Run in the tray, open at login, About | `features/app-tour.md` (new) |

`curriculum.ts` destinations also need Appearance, Network, Background and About.

## 5. Stack D: one PR per feature (bottom → top)

| # | Branch | Scope |
|---|---|---|
| D0 | `docs/readme-docs-site-plan` | This report and the plan |
| D1 | `docs/media-conventions` | `.template.md` allows `apiweave.app/media` embeds (rules: alt text, poster, size caps). |
| D2 | `docs/label-sweep` | Sentence-case labels and History → Runs, docs and lessons. Mechanical. Extend `phase5Labels.test.ts` to forbid the old spellings |
| D3 | `docs/missing-inputs` | Pre-run check across 5 pages + `placeholders-functions` lesson |
| D4 | `docs/app-shell` | New pages `features/app-tour.md` (sidebar/rail, status bar, tabs, right panel, empty state, command palette and shortcuts, Settings map incl. Canvas/Background/About) and `features/appearance.md` and `features/workspaces.md`; lessons `canvas`, `workspaces`, `settings`; new lessons Appearance and Tray/About; curriculum destinations |
| D5 | `docs/canvas-and-nodes` | Split `workflows-and-nodes.md` into `features/canvas.md` + `features/nodes/*` (http, assertion, control-flow, streaming, grpc, call-workflow, note-and-frame). Includes `first-workflow.md`, auth/retry/cookie jar; lessons `first-workflow`, `http-requests`, `delay-merge`; new lessons Auth and Retries |
| D6 | `docs/runs` | New `features/runs.md` (Runs tab, run view, rerun, reports); fix visualization, data-driven and load pages; lessons `runs-history`, `visual-debugging`, `load-runs`, `call-workflow`; new lessons Run with data and Version history |
| D7 | `docs/projects` | `projects.md` rewrite, `ci.md` export paths; lessons `projects`, `import-export` |
| D8 | `docs/environments-and-secrets` | Env/secret pages; lessons `environments`, `secrets` |
| D9 | `docs/import` | `swagger-import.md` → `features/import.md` (OpenAPI, HAR, cURL, WSDL, refresh/drift); Postman guide; lessons `openapi`, `curl-har`; new lesson Postman |
| D10 | `docs/presets` | Presets page and lesson |
| D11 | `docs/scripting-and-network` | New lessons Scripts and Network |
| D12 | `docs/git` | Git guide; lessons `git-remote`, `git-open`, `git-track` |
| D13 | `docs/agents-and-mcp` | Coding agents page; lesson `embedded-agents`; new lessons `/apiweave:e2e` and Approvals |
| D14 | `docs/install-and-reference` | Installation, reference pages, hub and index lists, `tutorials.md` counts, and sidebar order in `docs/meta.json` and `docs/features/nodes/meta.json` after the page splits. |

## 6. Site navigation (carbonmod-style groups)

```text
Getting started   Introduction · Installation · Your first workflow · Tour of the app · Concepts
Build             Canvas · Nodes (HTTP request, Assertion, Control flow, Streaming, gRPC, Browser step,
                  Call workflow, Note and Frame) · Variables and extractors · Environments and secrets ·
                  Scripting · Node presets
Browser testing   Browser steps
Run and debug     Runs · Visualization and debugging · Data-driven runs · Load runs
AI agents         Coding agents · MCP integration
Organize          Workspaces · Projects · Import (OpenAPI, HAR, cURL, WSDL) · Migrate from Postman ·
                  Keep tests in git
CI                Run tests in CI
App               Appearance · Network · Tutorials
Reference         Placeholders · Dynamic functions · Environment variables · Compatibility ·
                  Known limitations · Release and updates
Contributing      Architecture · IPC API · Node editor internals
```

## 7. Shot list (stack M + site)

`G` = README/docs loop (animated WebP, 3–8 s). `C` = site clip (mp4 + poster). `S` = still. All shots use the ShopFlow v2 demo, dark theme unless noted.

| Area | Shots |
|---|---|
| Hero | **C** trailer (re-render) · **C** narrated tour (re-render) · **S** shell overview, annotated (sidebar, toolbar, canvas mid-run, right panel, status bar) |
| First workflow | **G** New workflow → Add nodes → drag GET request → connect from Start · **G** Run → nodes light up → status bar → Runs tab · **S** Assertion Rules tab, status = 200 · **G** `{{` autocomplete |
| Canvas | **G** right-click → type "assert" → Enter · **S** toolbar + ⋯ More actions · **G** Ctrl+K jump to node · **S** `?` shortcuts · **G** frame selection + note · **S** Version history dialog |
| Nodes | **S** HTTP editor tab strip · **S** OAuth 2.0 auth · **G** editor Previous/Next with the branch picker · **S** Call workflow For each · **G** SSE stream · **G** gRPC Discover + streaming · **G** WebSocket run |
| Variables | **G** response Tree → Save as variable → `{{variables.x}}` · **S** provenance modal · **S** Functions tab |
| Env and secrets | **S** Settings › Environments · **G** Import variables… preview · **S** Add workspace secret · **S** missing-inputs dialog |
| Browser | **C/G** Record → steps land in the Recording frame · **S** needs secret + Save as secret · **C/G** Re-pick element · **C/G** Re-record from here · **S/C** evidence (expected/found + screenshot) |
| Runs | **S** Runs tab list + run view waterfall · **G** select run → loads on canvas → row frames node · **G** camera follow + Resume follow · **G** Rerun failed branches · **G** Run with data (Iteration n/m) · **S** Load run dialog · **S** HTML report latency table |
| Checks | **G** snapshot fails → Accept snapshot #N → green · **S** contract violations · **G** drift: Refresh from OpenAPI spec → Check the API icon |
| Agents | **C/G** agent dock: `/apiweave:e2e` builds and runs while the canvas lights up · **S** Settings › MCP server Connect your agents · **S** approval dialog (window capture can't see it: a still from a desktop screenshot) · **S** Settings › Agents roster · **S** agent launch menu |
| Organize | **S** project page (Run project, Latest run) · **G** Manage workflows reorder · **G** ⋯ → Move to project… · **S** Postman import preview · **S** workspace switcher |
| Git | **S** Version history (git) with a remote · **G** merge view resolve · **G** Add GitHub account (mask account and device code) · **S** sync status (Merge needed) |
| App | **S** theme gallery (8 tiles) · **G** theme cycling (dark → light → Catppuccin) · **S** Settings › Network · **S** Settings › Updates · **S** About |
| CI | **C** `apiweave run` terminal output + HTML report (re-take) · **G** passing terminal run → JUnit report → exit 0 |
| Import and reuse | **G** Import OpenAPI → Add to nodes → drag a template · **G** Save as preset → reuse it in another workflow |
| HTTP settings | **G** post-response script sets a variable and checks the response · **G** Retry this request → Until → Sent N times · **G** toggle Use cookie jar between requests |
| Sub-workflows | **G** Call workflow → For each → output array |
| Tutorials | **G** search the library → open a lesson → Follow along on the canvas |
