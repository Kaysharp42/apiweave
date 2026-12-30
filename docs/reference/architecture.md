# Architecture

*A high-level overview of how APIWeave's components fit together and how a workflow run moves through the system. It names the source files and classes behind each part where that helps you find them, for contributors and for users who want to know what runs where.*

## Prerequisites

None. This is a reference doc for users who want to understand the moving parts of APIWeave before diving into feature guides or local MCP setup.

## System Overview

```mermaid
graph LR
    User[User in the app] --> Renderer
    Agent[Local AI agent] -->|loopback HTTP, bearer token| McpBridge
    Browser[User's browser] -->|loopback HTTP, session token| WebHost[Web interface]
    WebHost -->|IPC handler invocation| MainProcess
    McpBridge -->|IPC handler invocation| MainProcess
    Renderer[Renderer<br/>React + React Flow] -->|typed IPC channel| MainProcess
    MainProcess[Electron main process<br/>Node.js] --> Repositories
    Repositories --> SQLite[(better-sqlite3<br/>single file)]
    MainProcess --> Runner
    Runner -->|HTTP| Upstream[Upstream services]
    MainProcess --> SecretStore[Encrypted secret store<br/>Libsodium sealed boxes]
    SecretStore --> SQLite
    Runner -->|progress events| MainProcess
    MainProcess -->|progress events| Renderer
    MainProcess -->|spawn, resize, kill| PtyHost[PTY host<br/>utility process]
    PtyHost -->|terminal output, MessagePort| Renderer
    PtyHost --> AgentCli[Coding agent CLIs]
```

The diagram shows the components that make up APIWeave and the paths a request can take from the user or a local agent to the database and back. The next sections describe each piece in plain language.

## Components

**Renderer** is a React single-page app built on the React Flow canvas library (`@xyflow/react`). It hosts the visual workflow editor, the right panel's **Variables**, **Functions** and **Runs** tabs, the settings pages, the project and workspace lists, and the tutorial library. The renderer never talks to the database directly; everything flows through the main process over a typed IPC channel exposed by the preload script.

**Canvas layout** code is in `app/shared/layout/` and is shared by the renderer and the main process, so the wand, imports and agents arrange a graph the same way. `lanes.ts` gives the one reading order everything follows: branch by branch, and joins after everything that leads to them. Chapters and layout blocks are always unbroken stretches of that order, so chapters never lead back into one another unless the workflow, or a group someone drew, does. The renderer routes the lines (`app/src/utils/edgeRoutes.ts`) from positions alone, so a hand-arranged canvas is routed too. A workflow stores its choice as `canvasLayout` (`rows`, `map` or `line`). **Map** is only a view: the saved workflow holds ordinary frames and positions, and the renderer draws folded chapters from them without writing what it draws.

**Right panel** is renderer-side, a resizable column beside the canvas. Its three tabs are the workflow's **Variables** and the values its steps make available; **Functions**, where the dynamic-function helper lists each function with its syntax and an example; and **Runs**, the workflow's run history with the run view. Environments and secrets are not canvas panels: they are pages under Settings (**Settings › Environments** and **Settings › Secrets**), alongside the rest of the workspace and app settings.

**Main process** is the Electron main process: a single Node.js process that owns the BrowserWindow, the IPC handler registry, the services, the repositories, the runner, the encrypted secret store, and the local MCP bridge. The main process is the only component that touches the database.

**PTY host** (`electron/pty_host.ts`) is an Electron utility process that owns the pseudoterminal of every [coding agent](../features/coding-agents.md) launched into the dock, and nothing else. The main process forks it the first time an agent is launched and tells it what to spawn, resize or kill; the session rows themselves stay in SQLite, written by the main process. Terminal output goes from the PTY host to the renderer over a `MessagePort`, so heavy output never passes through the main process's event loop. A native crash in the host takes down only the host, and a session survives a renderer reload. The host also reports whether each agent is producing output or idle, which drives the dock's busy/idle badge.

**IPC handler registry** is the typed single-channel router that wires the renderer's calls to the services. The same registry backs the local MCP bridge, so behavior is consistent regardless of which transport called it.

**Services** hold all business logic. The renderer and the MCP bridge both go through the services. The services know nothing about transport; they take typed input, return typed output, and write through the repositories.

**Repositories** are the only place that touches better-sqlite3. Every consumer (handlers, services, runner) goes through repository methods. The schema lives in `app/core/db/migrations/`.

**Runner** is the in-process execution engine. The `RunScheduler` claims pending runs, the `WorkflowExecutor` walks the node graph, `safe_http` makes the outbound HTTP calls, and `dynamic_functions` evaluates the placeholder functions. Progress is streamed back to the renderer over IPC as the run advances.

**Script sandbox** (`core/runner/script_sandbox.ts`) runs an HTTP request node's pre-request and post-response [scripts](../features/scripting.md). The host never evaluates user code itself: nothing the app or its CLI runs calls `eval`, `vm` or `new Function`. (`main.cjs` does contain one `new Function`, in Ajv, which the MCP SDK imports as its default JSON Schema validator; the MCP server is given the SDK's interpreter-based `@cfworker/json-schema` validator instead, so Ajv is never constructed.) A script runs in QuickJS compiled to WebAssembly (`quickjs-emscripten`), a separate engine with its own heap, in a fresh instance per script whose linear memory is capped at 32 MB above QuickJS's own, with an interrupt handler enforcing the script's time limit. Inside it there is no `require`, `process`, network, file system or timer; the only way out is one host function that serves the `aw` API (variables, HMAC/SHA-256, Base64, UUIDs, console output, test results) with strings in and strings out. Node's `vm` module was not used because it is not a security boundary, and `isolated-vm` because it is a V8-ABI native addon, which the app's N-API-only, never-rebuilt rule excludes. The WASM binary is embedded in the variant's JavaScript, so esbuild bundles it with no `.wasm` file to locate. A script is synchronous, so it does not run on the runner's thread — in the app that is the main process, which a `while (true) {}` would freeze until the deadline. `runScript` hands it to a worker thread (`core/runner/script_worker.ts`, built as `script-worker.cjs` beside `main.cjs` and the CLI, and listed in `build.asarUnpack`); cancelling the run terminates the worker, and idle workers are reused because starting one costs ten times a typical script. `aw.crypto.uuid()` still comes from the run's own generator: the worker blocks on a `SharedArrayBuffer` while the caller answers.

**Git tree worker** (`core/git/tree_worker.ts`, built as `git-worker.cjs` beside `main.cjs` and listed in `build.asarUnpack`) serializes, parses and merges workspace trees for version history, which takes long enough on a large workspace to freeze the window if the main process did it. It is one worker thread, started on first use; only plain data crosses, so the main process still makes every database read and write and runs git, and the build fails if the worker reaches Electron, SQLite or a repository. A worker that dies fails the calls it held and the next call starts another. Version history starts syncing once the window has loaded.

**Response validation** backs the `matches`/`notMatches`, `type` and `matchesSchema` [assertion operators](../features/nodes/assertion.md#validation-operators) and an HTTP node's [`responseSchemas`](../features/nodes/http.md#response-contract-checks). A regular expression comes from the workflow and the text it is tested against from a server, and V8 has no time limit for a regex, so a backtracking pattern could freeze the main process; `core/runner/regex_sandbox.ts` runs each match in a QuickJS instance (the script sandbox's engine and memory cap, one instance per run, a fresh runtime per match) whose regex engine polls the interrupt handler, stopping a match at 100 ms, with the input capped at 100,000 characters. JSON Schemas (`core/runner/json_schema.ts`) are validated by `@cfworker/json-schema`, which interprets the schema as data; Ajv was not used because it compiles every schema into JavaScript with `new Function`, which would turn a schema from a workflow or an imported spec into code the host runs. A validator is compiled once per schema per run.

**Encrypted secret store** is a tightly scoped layer inside the main process. It accepts Libsodium sealed-box submissions on the write path and stores the sealed ciphertext verbatim. At run time it opens the boxes with the key held in the per-install keyfile, which is itself sealed by the OS keychain (Keychain, DPAPI, GNOME Keyring or KWallet) where one is available, resolves the local scope chain (selected environment, then the workspace store), and returns decrypted values only to the runtime that needs them. The masking layer scrubs the value before any persistence. The secret store has no read API for stored values that can be reached by a user.

**Local MCP bridge** is an opt-in loopback HTTP server bound to `127.0.0.1`. It exposes the IPC handler registry as a second transport, so local AI agents on the same machine can drive the app. The bridge authenticates with a per-install bearer token that you can regenerate from Settings, and refuses any request whose `Host` is not its own loopback address. A run an agent starts that would send stored secrets waits for your approval in a native dialog, unless the MCP settings' **Skip secret approval for agent runs** switch is on; either way the run may reach only the destinations it reported. The bridge is off by default; until you enable it or the web interface, nothing is listening on any port.

**Hosting without the desktop window** (`core/host/`): `create_core.ts` builds the repositories, services, runner and the calls every host of the interface has, over an open database, and the desktop's `electron/main.ts` adds coding agents, the MCP server, updates, git accounts and everything that needs Electron. `start_host.ts` is the same core served by the web interface's server from plain Node.js, for another program to embed: it takes its own data folder, the built interface, the built git worker and a host name, and expects `migrations/` and `script-worker.cjs` beside its bundle, as the desktop build has them. It has workflows, runs, recording and version history, and no coding agents, updates or git accounts, so those calls do not exist there. A host can open a repository itself (`openRepository`), for a program that was started for one: it uses the workspace already connected to that address, else opens the one the repository holds, and makes a repository with no branch a new workspace with a first project. It moves a workspace to the branch asked for only while nothing exists only on the branch that is open, and otherwise, or when that branch cannot be opened, stays and says why. The call itself commits and pushes nothing; a workspace in `auto` mode then syncs as it always does. A host can add a place of the interface to its sign-in link (`#/…`), and the browser is there once signed in. A host can have a workspace's history start by hand (`gitStart`), and can keep what the page remembers (`memory`), which the browser otherwise keeps for one address, port included. It can give the product a name and a logo of its own (`brand`): the pages and the core's messages then say that name, while the repository format, the command line and the MCP server keep the name APIWeave. A run of such a host reads the files in the repository folder the host names, and the host is asked about any other; a host that names no way to ask is never asked, and every file is refused. A host may refuse with a sentence of its own, which the run's error then ends with, for a question that is answered somewhere else than the run is watched. A host that makes a person wait for its answer can say so in its own words, which the running run shows until the answer is there; the run stays `running`, and nothing of the wait is stored. A file in the host's data folder is refused whatever the folder and the answer say, and so is a path to the network, which cannot be checked without signing in to the server it names. The one exception is the checkout the app keeps there for the run's own repository: the folder and the question apply to it as to any other. Files inside a git folder are never sent, by a host, the app or the CLI. The host also states whether the browser runs on its own computer. If it does, a user types the paths of certificate files under Settings → Network. If not, the interface takes no certificate file path and no git remote URL that would be read from the host's disk, and a run that is refused says the same of every file outside the repository folder, whatever is there.

**Web interface** (`core/web/`, controlled by `electron/web_interface.ts`) is an opt-in loopback HTTP server that gives the user's own browser the renderer bundle, the IPC handler registry and the privileged calls. `src/utils/webBridge.ts` stands in for preload: router calls are `POST /api/invoke`. The events main sends the window arrive on a WebSocket, because a browser allows only six HTTP/1.1 connections per host across all its tabs, and the privileged calls (git, agents, recording, settings) and terminal output share it, which keeps keystrokes in order and tells main which tab is asking. A signed-in browser is trusted like the window: it does what the window does, and responses are not redacted as they are for agents. The privileged calls stay off the handler registry, so the MCP bridge has no route to them. A browser takes each start of the desktop app's interface for a new site: its name is `apiweave-<random>.localhost`, drawn in `core/web/host.ts`, so nothing a browser kept for an earlier name applies to it. What the page remembers is therefore kept by the app, in `app_settings` (`core/host/page_memory.ts`), and only the sign-in and a tab's copied nodes stay in the browser. A browser signs in with a single-use link the desktop app opens; the session is a token in the page's `localStorage`, sent with every call and with the socket, and the app holds its hash in memory. It is not a cookie, because a browser sends those to every port of the name, where another user of the computer may listen. A tab that lost its connection sends the token again only after the host has signed a fresh random number of the tab's with the hash it holds (`/api/proof`, `proveHost` in `src/utils/webSession.ts`), which something else on the port cannot do. The check starts when the tab notices the loss, so a request in the instant before is not covered. An answer that the sign-in is no longer held does not end the asking, since anything on the port can give it: the tab asks more slowly. From the moment it loses the connection the page also loads nothing more from the port: a script could read the token, and a browser keeps a connection opened for anything and would use it for a later request. For the same reason the check goes without the browser's credentials, on connections that nothing else uses. A first load and a reload are not covered: the page itself comes from whatever holds the port. The bundle itself is served without a session. All it then holds of the user's is the chosen theme, written into the page for the first paint, and only as one of the known names. Every request must name the interface's own `Host` (which stops DNS rebinding), and calls and the socket its own `Origin`. A program that embeds the interface may give it a name of its own, and may keep sign-ins across starts; moving to another port then ends them. On Linux, where the link stands in the browser's arguments for every user to read, a connection counts only when `/proc/net/tcp` says its other end is this user's (`core/web/peer_user.ts`). It listens on `127.0.0.1` and `::1`, since a browser may try either for a `.localhost` name, and first checks that nothing answers on the port, because Windows would let it bind over a program listening on every address.

**Stdio MCP launcher** (`core/mcp/launcher/`, built as `apiweave-mcp.cjs`) is what an external agent runs, with its own Node.js, so the bridge never looks missing just because the agent started before the app. Main copies it into the user-data folder on every launch, beside `mcp-token`, `mcp-launch.json` (how to start the app) and `mcp-catalog.json`, the handshake and tool/resource/prompt lists the bridge writes each time it starts. The launcher answers the agent's `initialize` and list requests from that catalog, starts the app with `--hidden` when the bridge is not reachable, and passes every other message to the bridge over loopback HTTP unchanged. It is a pipe, not a second server: it never opens the database, and the app stays the one process that owns it. It bundles all its dependencies and must not import Electron; the build fails if it does.

**Workflow analysis service** powers `workflow_diagnose`: a deterministic, value-free pass over the node graph that reports topology, reachability, assertion wiring, and extractor findings, and correlates run evidence when a run id is supplied.

**Assertion authoring service** backs the suggest/validate/apply assertion tools used by the assertion editor and by MCP agents.

**Run event broker** is the process-local fan-out for run transitions: every run status change lands on the renderer's progress channel and on any subscribed MCP session at once.

**Run camera** is renderer-side. While a run executes, it follows the active branch with a damped-spring tracker; any manual zoom or pan suspends the follow, the minimap freezes during camera motion, and a **Resume follow** pill lets you hand control back.

**Auto-update manager** runs in the main process, checks the GitHub release channel in the background (per the update policy in Settings), and drives self-install where the platform supports it. It installs only an update whose signature matches the public key built into the app.

**`app://` protocol handler** serves the renderer from the packaged bundle under a locked-down CSP instead of a plain file URL.

**Themes and the first frame** are split the same way as window chrome. The renderer owns the choice and resolves it: **Follow system** asks the operating system for light or dark, and a named theme is used as-is. A small inline script in the page head applies the stored theme before the first frame, so a dark-themed launch never paints the light ground first; the same script's hash is allowed by the CSP, and the main process is told the resolved theme and the preference so the native window background and title bar match from the moment the window appears. Main stores the preference (not the resolved theme) in `app_settings.window.theme`, so a **Follow system** user's next launch asks the OS again. The eight themes, the gallery and the storage keys are described in [Appearance and Themes](../features/appearance.md).

**Window chrome** is split between the renderer and main. The window has no title bar: the renderer marks its own top rows as drag regions (the sidebar head, and each route's first row, all `--aw-top-row` tall), and on Windows and Linux the minimize, maximize and close buttons come from Electron's `titleBarOverlay` at `NATIVE_CONTROLS_HEIGHT` (36px, the same height). The OS draws them natively over the window's top-right corner, which is also what gives Windows 11 its snap layouts; macOS keeps its traffic lights, placed (`trafficLightPosition` in `electron/main.ts`) in the sidebar head's top-left corner, within the 68px rail's width. Nothing in the page can paint over a native layer, so main colours it. The renderer tells main what it needs over the privileged `window:applyChrome` channel: the resolved theme, whether a dialog is dimming the page, and the theme preference. Main stores the preference in `app_settings`, so the next window opens in an explicit theme straight away, or asks the OS when the preference is `system`. Every dialog's backdrop is the `Backdrop` atom, which counts itself in `WindowChromeStore` while it is mounted. While that count is above zero, main mixes the backdrop's colour and opacity over the strip and its symbols (`electron/window_chrome.ts`), so the controls dim with everything else. The opacity is 80% `#0c0d0f` in dark and 40% `#17181a` in light. The atom and `window_chrome.ts` hold the same values, so a change to the backdrop must be made in both. On macOS the traffic lights are coloured by the OS and are not dimmed.

```text
dialog opens -> <Backdrop /> mounts -> backdrops: 1 -> applyChrome({ dark, dimmed: true })
             -> main: setTitleBarOverlay({ color: "#0c0c0e", symbolColor: "#39393b" })   (dark)
```

## Resource Model

APIWeave is a local-first app built around seven stored resource types, organized into workspaces. Every resource lives in the local SQLite database on your machine. A **workspace** is the container for your workflows, environments, projects, and presets; a personal workspace is created for you, and you can create more, or open one from a git repository. A workspace can be tracked in a local git repository, one commit per change, and connected to a remote that the app fetches from and pushes to as part of each sync cycle — see [Keep Tests in a Git Repository](../guides/git-workflows.md) and the [roadmap](../../ROADMAP.md).

| Resource | Visible to | Owner |
|----------|-----------|-------|
| Project | The workspace | The workspace it belongs to |
| Workflow | The workspace | The workspace (optionally grouped in a project) |
| Environment | The workspace | The workspace |
| Node preset | The workspace | The workspace |
| Secret (workspace) | Any workflow in the workspace | The workspace |
| Secret (environment) | Workflows that select the environment | The environment |
| Run | You | The workflow that produced it |

Secret values and run history stay on this machine. There are no outside collaborators, invites, service tokens, or audit log.

## Data Flow

A user clicking **Run** in the canvas triggers this sequence:

1. The renderer sends a typed IPC call to the main process with the workflow id and the selected environment id.
2. The main process validates the workflow and the environment, creates a `Run` record with a `pending` status, and enqueues the run with the `RunScheduler`.
3. The `RunScheduler` claims the run, the `WorkflowExecutor` walks the node graph from Start, and `safe_http` makes the outbound HTTP calls.
4. Each completed node is persisted through the run repository. The scheduler builds a masker per run from the secret values it resolved and applies it to every node result, node snapshot, final variable set, and progress event before it is stored or emitted, for the run and its Call workflow sub-runs alike. Each occurrence becomes `<SECRET>` when written as is, URL/form-encoded, backslash- or HTML-entity- or YAML-quote-escaped (mixed and nested encodings included), in base64 when it is long enough, in a `Basic` credential, and as a JSON number. A secret of 12 or more characters, or of 6 or more that are not all letters, is also matched in any case. Pictures of browser steps cannot be masked: `core/runner/browser/shown_secret.ts` reads what each frame shows, compares it outside the page and paints over the elements concerned. Text is masked before it is shortened, and snapshot baselines are masked before they are stored. Values shorter than four characters are not masked, since masking them would rewrite unrelated text across the history. The executor keeps the real values, so downstream nodes still send them.
5. Progress events are streamed from the main process to the renderer over IPC. The renderer updates node colors and result payloads in real time. No polling.
6. When the run reaches a terminal state, the run repository records the final status and the renderer marks the run complete. A run's browser is then closed, but the record does not wait for it: closing a launched browser can take tens of seconds while its temporary profile is deleted, so the run reads finished first and a headed window may linger briefly. The CLI's process exits after the browser has closed.

A local AI agent calling through the MCP bridge follows the same service path. The agent's tool call is mapped to a whitelisted IPC handler invocation and receives a secret-safe response projection. Run transitions fan out through a process-local event broker to both the renderer's progress channel and any subscribed MCP sessions; a session client subscribed to the run resource gets a `notifications/resources/updated` change signal and re-reads the snapshot, while simpler clients poll `runs_get` for current run metadata.

## Request Lifecycle

A single node execution follows a predictable lifecycle inside the engine:

- **Resolve scope**: confirm the workflow, the selected environment, and the variables.
- **Resolve secrets**: walk the scope chain (environment, then the workspace store) for each `{{secrets.NAME}}` placeholder and each secret a script names with `aw.secrets.get("NAME")`. The resolved values never leave the runtime path.
- **Resolve placeholders**: substitute dynamic functions, secrets, environment variables, workflow variables, and previous node results in the node's configuration.
- **Execute**: perform the node's action (an HTTP call, a delay, an assertion check, and so on). An HTTP request node runs its pre-request script on the resolved request just before sending it, and its post-response script on the response it ends with.
- **Extract**: capture values from the response into workflow variables for downstream nodes.
- **Mask and persist**: replace every resolved secret value (four characters or longer) in the result with `<SECRET>` before text is shortened, mask snapshot baselines before storing them, then store and emit only the masked copy.

If a node fails, the engine records the failure and consults that node's own `continueOnFail` setting to decide whether to stop that path or carry on past it.

## Storage

The SQLite database holds everything APIWeave needs to keep working across page reloads and app restarts:

- **Projects**: ordered groups of workflows.
- **Workflows**: node graphs, edges, variables, and per-workflow settings.
- **Workflow revisions**: gzipped snapshots of a workflow taken before a write replaces it (newest 50 per workflow, up to 90 days). Local only.
- **Runs**: execution history and overall status, with one row per node result. A response body or ARIA snapshot of 10 KB or more is compressed and stored once, however many results share it, and deleted with the last of them. Each workflow keeps its newest 100 runs by default, a data-driven or load run's iterations counting as one; older finished runs are pruned when a run finishes, or for a load run once when it starts and once when its last iteration settles. Passed steps' screenshots are kept for the newest 10 of those runs by default. Settings › Storage changes both limits and can delete runs by age, checked at startup and daily.
- **Environments**: variable maps, scope, and any pinned OpenAPI/Swagger URL.
- **Node presets**: workspace-scoped saved node configurations.
- **Secrets**: scope, metadata, key id, and sealed ciphertext. No plaintext, no read API.
- **App settings**: persisted preferences such as update and MCP bridge policies.

Large response payloads live in a separate blob table so they don't bloat the main records. The renderer reads them on demand.

## External Surfaces

APIWeave exposes three surfaces, all local:

- **Typed IPC channel** between the renderer and the main process. The channel is exposed to the renderer through the preload script and is the single point of contact for every server-side operation.
- **Local MCP bridge** at `http://127.0.0.1:<port>/mcp` for AI agents on the same machine. The bridge is opt-in, and uses a regenerable per-install bearer token.
- **Web interface** under a `.localhost` name for the user's own browser on the same machine, opt-in and signed in from the desktop app. See [Web Interface](../features/web-interface.md).

There is no remote trigger, no webhook, no public port.

Outside the app, the headless CLI (`apiweave run`, `app/core/cli/`) reuses the importers, repositories, scheduler, project runner and reporters under plain Node, with an in-memory SQLite database and secrets from its environment. It never imports Electron, the keychain or the MCP bridge; its build fails if anything on its import graph does. See [Run Tests in CI](../guides/ci.md).

Several outbound-only connections exist beyond those. The auto-update manager polls the GitHub release channel for updates. The app runs your own `gh` (GitHub CLI) or `glab` (GitLab CLI) to sign in to an account, to list its organizations, groups and repositories, and to create a workspace's repository (see [Keep Tests in a Git Repository](../guides/git-workflows.md)). The renderer loads a signed-in GitHub account's profile picture from `https://<host>/<login>.png`, without a token; GitLab accounts show initials and make no request. And the app runs your own `git` against a host you name to keep a tracked workspace in step with its remote — a sync cycle fetches, merges the two sides by record and field when both moved, and pushes the workspace's history (see [Sync with the remote](../guides/git-workflows.md#sync-with-the-remote)) — and to clone a repository when you click **Open workspace** in **Open from git…** (see [Open a workspace from git](../guides/git-workflows.md#open-a-workspace-from-git)). The git and account operations are bridged to the renderer through a privileged preload world that is not on the IPC router, so the MCP bridge cannot reach them. None of these accepts inbound connections.

## Related

- [Documentation Hub](../README.md)
- [Concepts](../getting-started/concepts.md)
- [Node Reference](../features/nodes/README.md)
- [Projects](../features/projects.md)
- [Environments and Secrets](../features/environments-and-secrets.md)
