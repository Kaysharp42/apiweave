<div align="center">

# APIWeave

**End-to-end API tests your coding agent can build, run and debug, on a canvas you can see.**

[![Latest release](https://img.shields.io/github/v/release/Kaysharp42/apiweave?label=release)](https://github.com/Kaysharp42/apiweave/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-informational)
![MCP](https://img.shields.io/badge/MCP-ready-8A2BE2)

[Install](#install) · [Connect your agents](#connect-your-coding-agents) · [`/apiweave:e2e`](#test-with-one-command-apiweavee2e) · [Docs](docs/README.md) · [Changelog](CHANGELOG.md)

</div>

---

Your coding agent just wrote an endpoint. Does it work? Does the whole journey work: sign up, log in, create an order, read it back, delete it, and get a 404 afterwards?

APIWeave answers that. It is a local-first desktop app where API tests are **workflows on a visual canvas**: requests, assertions, extracted variables and branches you can see. It ships an **MCP server** that Claude Code, Codex, OpenCode, Cursor, VS Code and Claude Desktop connect to in one click. In OpenCode, type `/apiweave:e2e "checkout flow"`; in Claude Code, type `/mcp__apiweave__e2e "checkout flow"`. It reads your code, builds the workflows, runs them against your environment and fixes its own mistakes. It reports the real API bugs it finds, with evidence. You watch the nodes light up on the canvas while it works.

No cloud account. No server to deploy. No test scripts to maintain. Everything stays on your machine.

## Why APIWeave

- **AI-native E2E testing.** One slash command takes an agent from "test the invoice API" to tested user journeys, with assertions after every request and negative cases included.
- **You can see what the agent built.** Agent-written tests are a graph on a canvas, not 400 lines of generated test code. Agent runs animate live, and every agent edit is a version you can undo.
- **It keeps agents honest.** The e2e prompt tells the agent to separate a broken test from a broken API, and never to weaken an assertion to turn a run green. Static diagnosis catches graph mistakes before any HTTP is sent.
- **Secrets stay secret.** Agents see secret *names*, never values. A run an agent starts that would use a secret waits for your approval in a native dialog, and can reach only the hosts the dialog lists.
- **It also helps your coding agent.** While it builds features, your agent has a real test harness it can drive: reuse existing workflows, rerun only the failed branch, read one node's response, and confirm the fix, without leaving the conversation.
- **From canvas to CI.** Track a workspace in git and run it in any pipeline with `apiweave run`, with JUnit and HTML reports and exit codes that fail the build.
- **Local-first.** One self-contained app with an embedded SQLite store. The MCP bridge listens only on `127.0.0.1`, behind a per-install token. No telemetry.

## How It Works

```mermaid
sequenceDiagram
    actor You
    participant Agent as Coding agent<br/>(Claude Code, Codex, OpenCode…)
    participant AW as APIWeave<br/>(MCP server + canvas)
    participant API as Your API

    You->>Agent: OpenCode /apiweave:e2e "orders: create, list, cancel"<br/>Claude Code /mcp__apiweave__e2e "orders: create, list, cancel"
    Agent->>Agent: Reads your routes, handlers and OpenAPI spec
    Agent->>AW: Finds the workspace, reuses existing workflows
    Agent->>AW: Builds journey workflows (extract ids, assert every step)
    AW-->>Agent: Static diagnosis: fix errors before sending any HTTP
    Agent->>AW: Run (you approve if secrets are used)
    AW->>API: Real requests
    AW-->>You: Nodes light up live on the canvas
    AW-->>Agent: Per-node results and failure context
    Agent->>Agent: Is it a workflow bug (fix it) or an API bug (report it)?
    Agent-->>You: Report: workflows, results, API bugs with evidence
```

## API and UI Tests in One Run

A workflow can also drive a web page. A **browser step** is one action in a real Chrome, Edge or Playwright Chromium: open a page, click, type, choose an option, check that text, a value or the address matches, or save a value into a variable. Browser steps sit on the same canvas as your requests, so one run can create an order through the API, sign in to the dev site and check that the order shows up.

- **Recorded, not hand-written.** Click **Record** in the canvas toolbar and use the page. Each action arrives on the canvas as a step while you work, named after what it acts on, and the recorder adds the check that proves each click changed the page.
- **No credential in the workflow.** A typed value that matches an environment variable or a secret is saved as `{{env.NAME}}` or `{{secrets.NAME}}`. A password that matches no secret gets a **needs secret** badge and a **Save as secret** button, and the typed value is discarded.
- **Fix one step, not the whole recording.** Right-click a step, or use its **⋯** button, to **Re-pick element**, **Re-record from here**, **Record after this step**, **Turn into extract** or **Make value a variable**.
- **Evidence for every step.** Expand a step on the canvas to see the page the run left behind, or open its screenshot full size. Each step keeps the page address, its accessibility tree and a screenshot with password fields painted over. `apiweave run --evidence-dir` writes them to disk for CI, and agents read them over MCP. `browser_inspect` shows an agent the real page, so it picks locators instead of guessing them.

See [Browser Steps](docs/features/browser-steps.md).

## Install

Download the installer for your OS from the **[latest release](https://github.com/Kaysharp42/apiweave/releases/latest)**. No Python, Node.js, database or Docker is needed to run the app.

| Platform | Download | Notes |
| --- | --- | --- |
| **Windows 10/11** (x64) | `APIWeave-<version>-win-x64.zip` | Extract the zip and run the `.exe` inside. Installs per-user with no admin prompt. An `.msi` is published too, for Intune and Group Policy. The bare `.exe` on the release is the in-app updater's download. |
| **macOS 13+** | `mac-arm64.dmg` (Apple Silicon) or `mac-x64.dmg` (Intel) | Drag APIWeave to Applications. |
| **Linux** (x64, glibc 2.34+) | `.AppImage`, `.deb`, `.rpm`, `.pacman` | See the commands below. |

```bash
# Linux: pick the package for your distro
sudo apt install ./APIWeave-<version>-linux-amd64.deb       # Debian, Ubuntu, Mint
sudo dnf install ./APIWeave-<version>-linux-x86_64.rpm      # Fedora, RHEL, openSUSE
sudo pacman -U APIWeave-<version>-linux-x64.pacman          # Arch, Manjaro
chmod +x APIWeave-<version>-linux-x86_64.AppImage && ./APIWeave-<version>-linux-x86_64.AppImage   # any distro
```

> [!NOTE]
> **The 1.0 installers are not code-signed.** On Windows, SmartScreen may warn on first launch: choose **More info → Run anyway**. On macOS, right-click the app and choose **Open**, or run `xattr -dr com.apple.quarantine /Applications/APIWeave.app`. Every update is still verified against the signing key built into the app before it installs. Windows and the AppImage update in place; macOS and the Linux packages show a notice linking to the new version.

The AppImage needs FUSE 2 (`sudo pacman -S fuse2` on Arch), or run it with `--appimage-extract-and-run`. On Arch, prefer the `.pacman` package. The app runs natively on Wayland, Hyprland included. The full guide, with first-launch details and troubleshooting, is [Installation](docs/getting-started/installation.md).

## Connect Your Coding Agents

To connect your agents, you turn on one setting and click **Connect**. You edit no config files.

1. Open APIWeave and go to **Settings → MCP server**.
2. Turn on **Enable local MCP server**.
3. Under **Connect your agents**, click **Connect all**, or **Connect** next to each client you use.
4. Restart the agent.

| Client | What **Connect** does |
| --- | --- |
| **Claude Code** | Runs `claude mcp add --scope user apiweave …` |
| **Codex** | Runs `codex mcp add apiweave …` |
| **OpenCode** | Adds `mcp.apiweave` to your global `opencode.json(c)` |
| **Cursor** | Adds `mcpServers.apiweave` to `~/.cursor/mcp.json` |
| **VS Code** | Adds `servers.apiweave` to your user `mcp.json` |
| **Claude Desktop** | Adds `mcpServers.apiweave` to `claude_desktop_config.json` (the Microsoft Store install's copy too) |

How the connection behaves:

- **Your agents can reach APIWeave even when the app is closed.** Each client runs a small stdio launcher. It answers at once and starts APIWeave hidden in the tray when a tool is needed, so starting your agent before APIWeave is fine.
- **APIWeave writes only the `apiweave` entry, and only when you click.** Comments, formatting and your other servers are left as they are. **Disconnect** removes the entry.
- **It needs Node.js 20 or newer** on your machine, because the launcher runs with your own `node`. The settings page tells you if it is missing.
- **The status of each client is shown**: Connected, Old entry (click **Replace**), Not connected, or Not found.

**Using another MCP client** (Gemini CLI, Copilot CLI, Windsurf, …)? Point it at the launcher. Copy the exact path from **Settings → MCP server**:

```json
{
  "mcpServers": {
    "apiweave": {
      "command": "node",
      "args": ["/home/you/.config/APIWeave/apiweave-mcp.cjs"]
    }
  }
}
```

The launcher lives in `%APPDATA%\APIWeave\` on Windows, `~/Library/Application Support/APIWeave/` on macOS and `~/.config/APIWeave/` on Linux. A direct HTTP config (`http://127.0.0.1:47271/mcp` with a bearer token) is also available. Recipes for every client are in [MCP Integration](docs/features/mcp-integration.md#client-configuration).

### Or launch the agent inside APIWeave

Open a workflow, click **Set folder** in the canvas toolbar and pick your API's source folder. Then click the agent button. Your agent opens in a dock beside the canvas, already connected to the MCP server and told which workflow, project and workspace it is working on. Ten agents are built in: Claude Code, Codex CLI, Gemini CLI, OpenCode, Cursor Agent, Aider, GitHub Copilot CLI, Qwen Code, Crush and Pi. You can add any other CLI. Most of them can resume a session later. See [Coding Agents](docs/features/coding-agents.md).

## Test With One Command: `/apiweave:e2e`

APIWeave publishes MCP prompts, and a client that supports them exposes each one as a slash command. The spelling is the client's own:

| Client | e2e command |
| --- | --- |
| OpenCode | `/apiweave:e2e "what to test"` |
| Claude Code | `/mcp__apiweave__e2e "what to test"` |

OpenCode documents an MCP prompt command as `<server>:<prompt>`. Claude Code's docs list a prompt in the `/` menu as `<server>:<prompt> (MCP)`, but the runnable command is `/mcp__<server>__<prompt>`: type `/mcp__apiweave__e2e`. That was verified with the Claude Code CLI v2.1.346, which rejected `/apiweave:e2e` as an unknown command.

> [!IMPORTANT]
> **Quote the task.** OpenCode and Claude Code pass only the first word to the command otherwise.

OpenCode examples:

```text
/apiweave:e2e "signup, login and password reset"
/apiweave:e2e "orders API: create, list with filters, cancel, and the error cases"
/apiweave:e2e "the endpoints I changed on this branch"
/apiweave:e2e "run the existing tests and fix what broke"
/apiweave:e2e
```

For example, in Claude Code:

```text
/mcp__apiweave__e2e "signup, login and password reset"
```

With no task, the agent asks what to test and suggests something based on your workspace and repository.

What the agent then does:

1. **Finds the scope.** It picks the workspace and project that match your repository, or the ones APIWeave launched it on. It reuses existing workflows and copies their base URL, auth and variable conventions.
2. **Learns the real API.** It reads your routes, handlers, validation and OpenAPI spec, so it tests what the code promises instead of guessing.
3. **Designs user journeys, not isolated calls.** It authenticates once and reuses the token. It creates, reads back, updates, lists and deletes, extracting ids from responses. It adds an assertion after every request, negative cases (invalid input, not found, unauthorized), and unique test data such as `{{uuid()}}`, so reruns do not collide.
4. **Diagnoses before running.** Every write returns a static diagnosis, which is free and sends no HTTP. The agent clears the errors before any real request goes out.
5. **Runs safely.** It says which environment and base URL it will hit, and asks first if that looks like production. Runs that use secrets wait for your approval.
6. **Debugs honestly.** On a failure it reads the failure context and the evidence. It fixes the workflow when the workflow is wrong. When the API is wrong, it keeps the failing assertion and reports the bug.
7. **Reports.** It lists the workflows created or changed, what each covers, the last run results, the API bugs found with evidence, and anything you still need to do, such as add a missing secret.

| Command | What it does |
| --- | --- |
| `/apiweave:e2e "task"` (OpenCode)<br>`/mcp__apiweave__e2e "task"` (Claude Code) | Find or build, run, debug and report end-to-end API tests. |
| `/apiweave:author_assertions` (OpenCode)<br>`/mcp__apiweave__author_assertions` (Claude Code) | Turn plain language ("it should return 200 and a token within 500 ms") into validated assertion rules. The agent shows a preview, then applies the rules after you approve. |

**Codex doesn't show MCP prompts**, and some other clients don't either. If your client shows prompts, its own menu or docs name the command; the OpenCode and Claude Code spellings above are the two verified here. Where there is no prompt command, just ask: *"Use APIWeave to test the checkout flow end to end."* Every connected agent receives APIWeave's instructions when it connects, so it knows how to work with the tools.

### What else your agent can do

Beyond the slash commands, a connected agent has the whole workspace at its disposal through the MCP tools:

- Map a workspace: which workflows call which endpoints, and which variables, environments and secrets they use.
- Find every node that calls `/orders` or uses `{{secrets.API_KEY}}`, across all workflows.
- Patch a workflow in place under a revision guard, so it never overwrites your unsaved canvas edits.
- Rerun only the failed branch, or start again from one node, reusing the upstream results.
- Read one node's stored request and response, with secrets redacted, to explain a failure.
- Suggest assertions verified against a real response, and run whole projects in order.
- Look at the page a browser step left open (`browser_inspect`), or list a gRPC server's services (`grpc_discover`), before writing the next step.

The full tool inventory, the guides served to agents and the security model are in [MCP Integration](docs/features/mcp-integration.md).

## Built for Trust

| Concern | How APIWeave handles it |
| --- | --- |
| Network exposure | The MCP bridge is off until you turn it on. It binds to `127.0.0.1` only and requires a per-install token. No webhooks, no remote triggers. |
| Secrets | They are encrypted at rest, with the key sealed by the OS keychain. Agents get names and metadata only. Secrets cannot be created or read over MCP. |
| Agent runs | A run that uses secrets waits for your approval (allow once, for this session, or always). It may reach only the hosts the dialog listed. |
| Agent edits | Every agent write keeps the previous version, so you can undo it. Writes use compare-and-swap against the revision the agent last read. |
| Exports | `.aweproject` bundles and git repositories hold `{{secrets.NAME}}` references, never values. |

## Everything Else in the Box

- **[The Canvas](docs/features/canvas.md)**: the toolbar, Add nodes and quick-add palettes, connections, the node editor, the JSON editor, version history and saving.
- **[Node Reference](docs/features/nodes/README.md)**: HTTP, SSE, WebSocket, gRPC, browser, assertion, delay, merge, call-workflow, start and end nodes, with notes and frames on a React Flow canvas.
- **Protocols beyond REST**: GraphQL, JSON-RPC 2.0 and SOAP bodies with [WSDL import](docs/features/nodes/http.md#soap); [WebSocket](docs/features/nodes/streaming.md#websocket) and [gRPC](docs/features/nodes/grpc.md) nodes, unary or server streaming, with **Discover** from server reflection or `.proto` files.
- **[Variables and Extractors](docs/features/variables-and-extractors.md)**: chain requests with `{{variables.x}}`, `{{env.x}}`, `{{prev.x}}`, `{{secrets.x}}` and [dynamic functions](docs/reference/dynamic-functions.md). Paths take dot notation, RFC 9535 JSONPath (`$..id`) or XPath (`xpath:`).
- **Snapshot and contract checks**: a [`matchesSnapshot`](docs/features/nodes/assertion.md#snapshots) rule records a baseline and fails when the response changes, with `ignorePaths` for timestamps and ids. OpenAPI-imported requests are [checked against their response schemas](docs/features/nodes/http.md#response-contract-checks) (`off`, `warn` or `fail`).
- **[Scripting](docs/features/scripting.md)**: sandboxed pre-request and post-response JavaScript.
- **[Data-Driven Runs](docs/features/data-driven-runs.md)**: run a workflow once per row of a CSV or JSON file, or call a workflow once per item of a list with **For each** on a Call workflow node.
- **[Load Runs](docs/features/load-runs.md)**: run one workflow many times at once, with per-step latency percentiles, error rate and throughput, and thresholds such as `p95<500` that fail the build.
- **[Visualization and Debugging](docs/features/visualization-and-debugging.md)**: run timeline, variable provenance and camera-follow during runs, plus rerun from any node.
- **[Projects](docs/features/projects.md)**: ordered suites of workflows, with `.aweproject` export and import.
- **[Environments and Secrets](docs/features/environments-and-secrets.md)**: environments that inherit from a base environment, and an encrypted secret store.
- **[Keep Tests in Git](docs/guides/git-workflows.md)**: sync a workspace with GitHub, GitLab or any remote, with built-in sign-in and branches. A new workspace, including one an agent creates, can start out with its own repository.
- **[Run Tests in CI](docs/guides/ci.md)**: the headless `apiweave run` CLI, with no Electron and no window.
- **[Import OpenAPI, HAR, cURL and WSDL](docs/features/import.md)** and **[Postman Import](docs/guides/migrating-from-postman.md)**.
- **[Network](docs/features/network.md)**: proxies, private certificate authorities and client certificates.
- **[Node Presets](docs/features/node-presets.md)**: reusable node configurations across a workspace.

### Run in CI

```bash
curl -fsSL -o apiweave-cli.tgz \
  https://github.com/Kaysharp42/apiweave/releases/latest/download/apiweave-cli.tgz
npm install -g ./apiweave-cli.tgz            # Node.js 22.12+

export APIWEAVE_SECRET_API_TOKEN="$TOKEN"    # secrets come from CI variables
apiweave run ./tests --env Staging --reporter cli,junit

# browser steps: pick the browser and keep each step's screenshot and ARIA snapshot
apiweave run ./tests --env Dev --browser chrome --evidence-dir reports/evidence

# fail on contract violations, and compare snapshots against the committed baselines
apiweave run ./tests --env Staging --contract fail --snapshots .apiweave-snapshots.json

# load run: 20 at a time for 60 seconds, failing the build if p95 goes over 500 ms
apiweave run ./tests --workflow "Search" --concurrency 20 --duration 60s --threshold "p95<500"
```

Exit code `0` means every test passed, `1` means a test failed or a load threshold was breached, and `2` means a usage or configuration error. `--update-snapshots` records new baselines when a response change is intended. See [Run Tests in CI](docs/guides/ci.md).

## Documentation

- **[Documentation Hub](docs/README.md)**: start here.
- **[Your First Workflow](docs/getting-started/first-workflow.md)**: a five-minute tour of the canvas.
- **[Browser Steps](docs/features/browser-steps.md)** and **[Load Runs](docs/features/load-runs.md)**: UI checks in the same run as your API tests, and the same workflow under load.
- **[MCP Integration](docs/features/mcp-integration.md)** and **[Coding Agents](docs/features/coding-agents.md)**: everything about agents.
- **[Compatibility policy](docs/reference/compatibility.md)**: what 1.x keeps stable for MCP tools, workspace repositories, `.aweproject` bundles and the CLI.
- **[Known limitations](docs/reference/known-limitations.md)** and **[Releases and updates](docs/reference/release-and-updates.md)**.

## Build From Source

```bash
git clone https://github.com/Kaysharp42/apiweave.git
cd apiweave
./scripts/setup.sh          # Windows: .\scripts\setup.ps1
cd app && npm run dev       # launch the desktop app in development mode
```

Source builds need Node.js 22.12+. On Linux, `node-pty` compiles a native addon, so you also need `make`, `python3` and a C++ compiler. Build an installer with `scripts/desktop.sh build` (or `scripts/desktop.ps1 build` on Windows). If your global npm config sets `allow-scripts=false`, `scripts/setup.sh` downloads the Electron binary manually.

The stack: Electron 44 with an embedded SQLite store (better-sqlite3), a React 19 + React Flow 12 renderer (Vite, Tailwind CSS 4, Zustand), strict TypeScript, and a typed IPC handler registry that also backs the MCP bridge. See [Architecture](docs/reference/architecture.md).

```text
app/
  src/       React renderer: canvas, contexts, components
  electron/  Electron main process, preload worlds, PTY host
  core/      IPC handlers, repositories, runner, services, MCP bridge, CLI
  shared/    Cross-process TypeScript contracts and Zod schemas
scripts/     setup / start / build (Linux, macOS, Windows)
docs/        User-facing documentation
```

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, branching, commit style and the pull-request flow, and [AGENTS.md](AGENTS.md) for the developer guide. What's next is in [ROADMAP.md](ROADMAP.md); what has shipped is in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
