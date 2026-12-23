# APIWeave — OpenCode Agent Instructions

> **Stop and Read**: `apiweave-context.md` is the single source of truth for detailed architecture, design tokens, and UI components. Read it before starting any feature work.

- Do not preserve backward compatibility. Remove obsolete paths instead of
adding compatibility layers, fallbacks, or migrations.
- Choose the simplest implementation that fully meets the current
requirements. Avoid speculative abstractions, configuration, and
indirection.
- Grow the system in layers. Start from the smallest version that works end
to end, and add each new capability on top of a product that already
works. Never trade a working product for unfinished complexity.
- Keep components modular and concerns clearly separated.
- Prefer established, well-maintained libraries when they reduce overall
complexity or improve reliability. Do not reimplement common
functionality without a clear reason.
- Lean on the dependencies already in the project before writing your own
implementation or adding packages. Do not assume a library lacks a
capability without checking its documentation and types.
- Make architectural decisions for the long term. Do not accept a stopgap
that only works for now and is meant to be replaced later.

## What This Repo Is Now

APIWeave is a local-first Electron desktop app. The Python backend, MongoDB, separate worker, FastAPI, Beanie, Motor, and Docker Compose stack are gone. The whole product is one process: Electron's main process runs the workflow executor, the IPC handler registry, the SQLite store, and the local MCP bridge; the renderer is the ReactFlow canvas. See [README.md](README.md) for the architecture summary and [docs/reference/architecture.md](docs/reference/architecture.md) for the moving parts.

## Critical Development Commands

Run these from the single `app/` package after every phase:

```bash
cd app
npm test                 # Renderer + desktop + shared unit tests
npm run typecheck        # Renderer and desktop TypeScript configs
npm run lint             # Renderer, desktop, and shared linting
npm run build:app        # Build renderer and Electron bundles
npm run build            # Build the installable desktop package
```

### Dev Shell

- `scripts/setup.sh` (Linux/macOS) / `scripts/setup.ps1` (Windows) — install the single dependency graph in `app/`.
- `scripts/start.sh` / `scripts/start.ps1` — run the desktop app in dev.
- `scripts/build.sh` / `scripts/build.ps1` — build the desktop installer.
- `scripts/desktop.ps1 build` (Windows) / `scripts/desktop.sh build` (Linux/macOS) — build the desktop installer.
- For day-to-day development, run `npm run dev` from `app/`; it creates a development-mode renderer bundle, builds Electron, and launches the app with the renderer embedded behind `app://local/`. No renderer HTTP server is started. Restart the command after source changes.

## Architecture & Code Quirks (Do Not Violate)

### Frontend

- **WorkflowContext is Sacred**: `app/src/contexts/WorkflowContext.tsx` is the single source of truth for canvas state. Bypassing it for variables or settings will cause sync bugs.
- **Auto-Save with explicit flush**: State changes trigger a 700ms debounced auto-save over IPC. A **Save** toolbar button and `Ctrl+S` flush to disk immediately, bypassing the debounce. Do not add any other manual save paths.
- **TypeScript STRICT**: `.ts`/`.tsx` ONLY. `any` is strictly forbidden.
- **ONE Type Per File**: Every interface/type MUST be in its own file under `src/types/` and exported via `index.ts`.
- **UI Reusability**: Never use raw HTML elements with Tailwind classes when a component exists. Always use `Button`, `IconButton`, `Panel`, `FormField`, `Card`, etc. (See `apiweave-context.md`).

### Desktop

- **Single process**: The Electron main process owns everything except the renderer UI. There is no separate backend, worker, or database server. Keep it that way.
- **Repositories only**: All SQLite access goes through `app/core/repositories/`. The IPC handlers, the runner, the MCP bridge, and any other consumer must call repository methods. No raw `better-sqlite3` queries outside `core/db/` and `core/repositories/`.
- **IPC handler registry**: New server-side operations go into `app/core/ipc/handlers/<domain>.ts` and are registered through `app/core/ipc/handlers/index.ts`. The renderer calls them through the typed channel exposed by `app/electron/preload.ts`. Don't add a new `ipcMain.handle(...)` call scattered across the codebase; route through the registry. The exception is the privileged bridges below.
- **MCP bridge is a second transport over the same router**: `app/core/mcp/` exposes the IPC handler registry as a local HTTP server bound to the loopback interface, so a handler on the router is *reachable by any local agent*, not just by the renderer. Which handlers are actually published is an explicit whitelist in `app/core/mcp/tools.ts`, with a test asserting the exclusions stay excluded — a new handler is exposed to agents only once it is added there.
- **External agents reach the bridge through the stdio launcher, which is a pipe**: `app/core/mcp/launcher/` builds `apiweave-mcp.cjs`, which an agent runs with its own `node` (Node.js 20+). Main copies it into userData on every launch, so the path never moves: an AppImage's mount and an install folder both do. It answers `initialize` and the four list requests from `mcp-catalog.json`, which `McpHost` writes on every start. It starts the app with `--hidden`, and `second-instance` ignores that flag, so a running app's window never pops up. Everything else it forwards over loopback HTTP unchanged. It must never open SQLite or call a service: that would make a second process owning the data. It bundles every dependency, because no `node_modules` sit beside it in userData, and it must not import Electron. A tool call is retried after a dropped connection only if the catalog marks the tool `readOnlyHint`, because a write may already have run.
- **Connect your agents writes other applications' configs, and only on a click**: `app/core/mcp/connect/` registers the launcher in six clients' *user* configs, never a project's (a project is a repository). It is privileged: `mcp:listAgentConnections`/`connectAgent`/`disconnectAgent` sit off the router behind `requireTrustedSender`, because no MCP client may edit another app's files. Claude Code and Codex are written only through their own `claude mcp`/`codex mcp` commands. `~/.claude.json` is Claude Code's live state file, and TOML has no comment-preserving editor; both are only *read*. The JSON clients are edited in place with `jsonc-parser`'s `modify`: never re-serialize, because these files hold comments. Once Codex or OpenCode is connected, `AgentService` launches it with no per-session `apiweave` (`hasGlobalMcpEntry`). Both merge a session entry into the user's entry of the same name: Codex rejects `url` on a stdio server, and OpenCode 1.x merges per server.
- **Privileged operations bypass the router**: anything a local agent must never be able to invoke — installing an update, spawning a process — is registered with a direct `ipcMain.handle` behind `requireTrustedSender` and exposed through its own preload world in `app/electron/preload.ts`. `__APIWEAVE_IPC__` is the router channel; every other world is privileged: `__APIWEAVE_DESKTOP__` (window theme, close/quit handshake, tray and open-at-login), `__APIWEAVE_MCP__` (enable, disable and token for the bridge itself, agent-run approvals), `__APIWEAVE_UPDATES__` (check, download, install), `__APIWEAVE_AGENTS__` (agent roster, folders, launching and session I/O), `__APIWEAVE_OAUTH__` (OAuth sign-in for HTTP nodes), `__APIWEAVE_NETWORK__` (proxy and certificate settings) and `__APIWEAVE_GIT__` (version history, remotes, branches, account sign-in and repository creation). An agent session's output `MessagePort` cannot cross `contextBridge`, so preload re-posts it to the page with `window.postMessage`. Off the router there is no path from the MCP bridge to reach it at all, which makes the safety structural rather than dependent on remembering to omit it from the whitelist.
- **No secrets in exports**: `.aweproject` bundles carry references only. Secret values, ciphertext, private keys, and tokens never appear in exports or in any read API.
- **Pseudoterminals run in the PTY host, not in main**: `app/electron/pty_host.ts` is an Electron `utilityProcess` that owns every embedded agent's PTY and nothing else, forked lazily by `app/electron/agent_process_manager.ts`. A native crash there takes down only that process, sessions survive a renderer reload, and terminal output reaches the renderer over a `MessagePort` rather than through main — so throughput never depends on main's event loop. A port is delivered to exactly one holder: render one terminal per session, never two. Both responsive layout branches of `MainLayout` are in the DOM at once, so the branch that mounts the agent panel is chosen in JS from the breakpoint (`useMediaQuery`), not with `hidden`/`md:hidden` — CSS hides the second copy without stopping it taking the port.
- **A live agent is either working or waiting, and only the PTY host can tell**: `status` distinguishes `starting`/`running`/`exited`/`failed` — process facts — and says nothing about whether the agent is producing output or sitting at its prompt. That comes from `agent.activity`, which the host derives from its own data callback (`PTY_IDLE_AFTER_MS`) and reports on the edges only. It is deliberately never persisted: it flips several times a minute, belongs to no column on the session row, and would be a lie the moment the app restarts. `AgentSessionsProvider` holds it in memory as `busySessionIds` and — unlike every other session event — does **not** refresh the list for it. A spinner in the agents UI must be driven by that flag, not by `status`: a badge that animates for every live session animates for agents that are doing nothing, which is where the reader learns to ignore it.
- **A session row is APIWeave's; the conversation is the agent's**: `sessionId` names a row and means nothing to the CLI. `agentSessionRef` is the CLI's *own* id for the conversation, and it is what makes a finished session resumable. **A row is a conversation, not a run**: resuming reuses the row (`AgentRepository.reviveSession` clears the previous run's outcome and moves `startedAt`), because a list of near-identical rows is not something a user can navigate. Three consequences, each of which was a bug first: `AgentEventBroker` clears its terminal flag on `agent.started` or the second run's exit is swallowed as a duplicate; the PTY host `retire`s an entry it is about to replace under the same id, or the old session's port leaks and the terminal reads a dead channel; and the dock keys `AgentTerminal` on `sessionId:startedAt`, or React keeps the old xterm on its closed port. Two capture routes, declared per agent in `shared/agents/builtin-agents.ts`: `assign` mints the id and passes it at launch (`--session-id`), `scan` watches output for a pattern the agent prints. Resume args are spliced immediately after `argv` and before everything else, because for some CLIs resuming is a *subcommand* (`codex resume <id>`) that must be the first word. Every flag in that table is a claim about someone else's CLI: only ship one confirmed against docs or source, and leave `resumeArgs` empty otherwise — an agent that never offers Resume is a smaller loss than an offer that errors when a user is trying to recover lost work.
- **Session metadata is written past the terminal-status guard, and only it**: `recordProcessEvent` and `AgentRepository.updateSession` both refuse to move a row out of `exited`/`failed`. `agent.sessionRef` and `agent.title` are handled *before* that guard, because an agent that mints its own id prints it in the banner it writes as it exits — so the ref for a resumable session almost always arrives after the row is terminal. `AgentEventBroker` likewise drops post-terminal `agent.activity` but must never drop those two. Neither is status, so writing them late cannot resurrect anything.
- **Playwright Firefox installs run in a utility-process host whose worker thread replaces Playwright's forked downloader**: `app/electron/browser_install_host.ts` (built to `dist/desktop/browser-install-host.cjs`, forked with `utilityProcess.fork` by `BrowserInstaller`) is the only writer of `<userData>/browsers`. The packaged app disables the runAsNode fuse, so Electron in Node mode cannot run Playwright's installer; `child_process.fork` is replaced only inside that host by a worker thread running `registry.installBrowsersForNpmInstall(["firefox"])` from `playwright-core/lib/coreBundle`, an internal path whose exports are guarded by a test. `PLAYWRIGHT_BROWSERS_PATH`, temp variables and folder creation exist only in that host; main deletes `.download`, `__dirlock` and the current `firefox-<revision>` folder before an install, removes a partial folder after a failed or cancelled host exit, and starts the new copy once through `launchBrowser` before reporting success. A proxy login is reached through main's loopback relay so its password never enters the host's environment or process list; only a folder with `INSTALLATION_COMPLETE` and its executable is launched, and the shared Playwright cache is never written.
- **An agent is briefed by APIWeave, not by the user**: a launched agent is told what it is attached to before the user types anything, because otherwise they retype it every session — and an agent that is not told starts by grepping the working directory for a workflow that was never on disk. Two carriers, and the split is not a preference: the MCP server's `instructions` (`core/mcp/guide.ts`) reach *every* agent because they ride in `initialize`, and are therefore static and paid for on every connection; the per-session briefing file (`core/agents/session_briefing.ts`) carries what only a launch knows — the workflow, the workspace, the folder — and reaches only agents whose CLI has somewhere to put standing instructions: a flag (Claude Code's `--append-system-prompt-file`) or a config file named by an environment variable (OpenCode's `OPENCODE_CONFIG`, whose `instructions` array names the briefing by absolute path — relative paths resolve against the *project* directory, and OpenCode deep-merges config layers per server, so the generated file sets `enabled`/`url`/`headers` explicitly to beat a stale global `apiweave` entry; see `core/agents/opencode_config.ts`). A briefing is a *file* named for its session, never text spliced into argv: on Windows a `.cmd` shim runs through `cmd.exe /c`, where the briefing's own newlines and `&` are command syntax. It is scratch like the MCP config beside it — same per-session owner, same delete on the terminal transition, same startup sweep. Never write either into the user's repository: that folder is a git checkout, which is the same reason `.mcp.json` goes to userData.
- **The CLI is plain Node, and the build enforces it**: `apiweave run` (`app/core/cli/`, bundled by `npm run build:cli` into `dist/cli/apiweave.cjs`) runs exported files in CI with no Electron, keychain or MCP: it imports them into an in-memory SQLite database through the same import services and runs them with the same `RunScheduler`/`ProjectRunner`/reporters, with secrets injected through the scheduler's `resolveSecret` from environment variables. Its esbuild entry fails if anything on its import graph imports `electron`, so code shared with it (repositories, services, runner) must stay Electron-free. Exit codes are a contract: 0 passed, 1 a test failed, 2 usage/config error.
- **Native addons must be N-API, and are never rebuilt**: `build.npmRebuild` is `false` and nothing rebuilds addons for Electron's ABI. better-sqlite3 ships N-API prebuilds, and node-pty 1.1.0 ships N-API prebuilds for Windows and macOS (x64 and arm64); both load unchanged under Node (vitest) and Electron. node-pty has no Linux prebuild, so on Linux `npm install` compiles it from source with node-gyp — still an N-API addon, built once against Node's headers and loaded unchanged by Electron, which is why `scripts/setup.sh` and a Linux source build need `make`, `python3` and a C++ compiler. That install-time compile is not an Electron rebuild, and nothing may turn it into one. A new native dependency that is V8-ABI rather than N-API brings that whole rebuild problem back — electron-builder would rebuild every native dependency it finds, and node-pty answers a rebuild by deleting its own shipped prebuilds and demanding a C++ toolchain. Anything with a native binary or a worker resolved from `__dirname` also belongs in `build.asarUnpack` — an addon left inside `app.asar` fails at runtime, and node-pty's Windows conout worker fails by *hanging for ever* rather than by throwing.

## Design Context

- **PRODUCT.md** (root): Strategic product register, users, brand personality, design principles, and anti-references.
- **DESIGN.md** (root): Visual design system — colors, typography, elevation, components, do's and don'ts. Follows Google Stitch DESIGN.md format.
- **app/DESIGN_SYSTEM.md**: Full component inventory, atomic design architecture, DaisyUI themes, CSS custom properties, and the redesign contract.
- **`.impeccable/` directory**: Design tooling config for `/impeccable` commands.

## MCP Tools (codebase-memory-mcp)

- **Use `codebase-memory-mcp` tools** for codebase queries BEFORE falling back to grep/read — `get_architecture`, `search_graph`, `trace_path`, `search_code`, `detect_changes`. Avoid file-by-file exploration when the graph already has the answer.

## Commits & Work Tracking

- Commit messages follow conventional-commit style (`feat(scope):`, `fix(scope):`, `refactor(scope):`, `docs(scope):`), as used throughout the git history.
- **NEVER stage or commit** local working notes, scratch files, or any file under `docs/.scratch/`.

## graphify

This project keeps a knowledge graph at graphify-out/ (chunk, AST, and semantic caches) with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- For codebase questions, run `graphify query "<question>"` when a queryable graph is available. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than a full report or raw grep output.
- Dirty or intermediate graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
