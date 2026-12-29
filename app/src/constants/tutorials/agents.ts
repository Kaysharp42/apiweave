import type { TutorialChapter } from "../../types";
import { appName } from "@shared/utils/appName";

/**
 * Chapter 8 — Agents. Embedded coding-agent sessions and the local MCP bridge.
 */
export const agentsChapter: TutorialChapter = {
  id: "agents",
  title: "Agents",
  summary:
    "Run a coding agent beside the canvas, and let a local AI agent drive the app over MCP.",
  lessons: [
    {
      id: "embedded-agents",
      chapterId: "agents",
      title: "Embedded coding agents",
      summary:
        "The installed-CLI prerequisite, the roster, launching in a folder or workflow, the briefing, the dock, activity status, and stop/history/resume.",
      outcome:
        "You can launch a coding agent in the app, watch it work next to the workflow, and resume a finished conversation.",
      keywords: [
        "agent",
        "agents",
        "claude code",
        "codex",
        "terminal",
        "dock",
        "session",
        "resume",
        "resume this session",
        "briefing",
        "roster",
        "custom agent",
        "agent options",
        "pty",
      ],
      durationMinutes: 7,
      prerequisites: [
        "At least one supported coding-agent CLI installed and authenticated on this machine.",
      ],
      steps: [
        {
          title: "Check the roster",
          instruction:
            "Choose Settings in the sidebar navigation, then Agents. The panel lists built-in agents with an availability badge: Ready, Not installed, Broken or Unsupported.",
          detail:
            `Every agent is a CLI you install and authenticate yourself. ${appName()} launches it under your credentials and never proxies or bundles access.`,
        },
        {
          title: "Confirm a CLI is installed",
          instruction:
            "If an agent shows Not installed, install its CLI and authenticate it, then click Refresh in the roster.",
          detail:
            "Refresh re-probes availability; each row's Install link opens the vendor's docs.",
        },
        {
          title: "Add a custom agent if needed",
          instruction:
            "Click Add custom agent and fill in Key, Display name, Command, Arguments, Opening prompt, Prompt flag, MCP config arguments and Environment, then select Add agent.",
          detail:
            "Prompt flag names the flag that carries the opening prompt, and is required when Opening prompt is As flag value. Remove on a custom agent's row deletes it after a confirmation; an edited built-in offers Reset to default instead.",
        },
        {
          title: "Set the folder, then launch",
          instruction:
            "In the canvas toolbar, click Set folder first. Once the workflow or its project has a folder, the button shows the agent's name; open Agent options (the arrow) for the folder header, Task for the agent (optional), a row per ready agent, Open in my terminal, Change folder… and Clear folder.",
          detail:
            "A launch attaches the agent to a workflow and a folder so it does not start by grepping for a workflow that was never on disk. Without a ready agent the button reads No agent.",
        },
        {
          title: "Read the briefing the agent receives",
          instruction:
            `Know that the agent is briefed by ${appName()} before you type anything: the MCP server's instructions reach every agent, and a per-session briefing file carries the workflow, workspace and folder for CLIs that accept standing instructions.`,
          detail:
            "Briefing and MCP config files are scratch: they are written per session outside your repository and deleted when the session reaches a terminal state.",
        },
        {
          title: "Work in the dock",
          instruction:
            "The terminal opens in the agent dock column beside the canvas. Type into it as you would a normal terminal, and keep editing the workflow alongside it.",
          detail:
            "The dock sits between the sidebar and the canvas, and only one terminal is mounted per session because a session's output port has exactly one holder.",
        },
        {
          title: "Read activity versus process status",
          instruction:
            "The status badge reports process facts: starting, running, exited or failed. A separate activity signal tells you whether the agent is busy producing output or waiting at its prompt.",
          detail:
            "A spinner is driven by the activity signal, not by status — a live session that is idle does not animate.",
        },
        {
          title: "Stop a session",
          instruction:
            "Use the stop control on a live session to end it. Remove a session row to tidy the list; removing does not delete the underlying CLI conversation.",
        },
        {
          title: "Resume a finished conversation",
          instruction:
            "When an agent supports resume, a finished session offers Resume this session. Resuming reuses the same row and moves its start time, because a row is a conversation rather than a single run.",
          detail:
            "Not every CLI offers resume; an agent with no verified resume flag simply never shows the action.",
        },
        {
          title: "Find past sessions",
          instruction:
            "Open the Agents section in the sidebar. Live sessions sort first, then the most recent; selecting one opens it in the dock.",
        },
      ],
      example: {
        caption: "Where each part lives",
        language: "text",
        code: "Settings -> Agents      configure the roster, add a custom agent\nCanvas toolbar          Set folder first, then launch; Agent options for the rest\nProjects list           launch in the project folder\nSidebar -> Agents       every session, live first; select to open\nDock (beside canvas)    the terminal for the selected session",
      },
      expectedResult:
        "A launched agent starts in the dock with a briefing already in hand, reports whether it is busy or waiting, and can be stopped, removed, or resumed when its CLI supports it.",
      troubleshooting: [
        {
          title: "An agent shows Broken",
          instruction:
            "The CLI is installed but failed a probe. Confirm it runs in a terminal, then refresh availability.",
        },
        {
          title: "An agent shows Not installed",
          instruction:
            "The detection command is not on PATH. Install and authenticate the CLI, then refresh.",
        },
        {
          title: "Resume is not offered",
          instruction:
            "That CLI has no verified resume flag in the roster. Start a new session instead.",
        },
        {
          title: "The terminal is blank",
          instruction:
            "Only one terminal may hold a session's output port. Close a duplicate view of the same session and reopen it.",
        },
      ],
      relatedLessonIds: ["mcp", "settings", "projects"],
      destination: { label: "Configure agents", path: "agents" },
    },
    {
      id: "mcp",
      chapterId: "agents",
      title: `Drive ${appName()} over MCP`,
      summary:
        "Enable the local bridge, connect a client with the token, use tools, resources and prompts, and see agent writes and runs in the app.",
      outcome:
        "A local AI agent can create, run and inspect workflows through a loopback-only, token-gated MCP server.",
      keywords: [
        "mcp",
        "model context protocol",
        "agent",
        "bridge",
        "token",
        "tools",
        "resources",
        "prompts",
        "loopback",
        "claude",
        "cursor",
        "vs code",
        "opencode",
        "codex",
        "gemini",
      ],
      durationMinutes: 8,
      prerequisites: [
        "An MCP client on the same machine, such as Claude Desktop, Cursor, VS Code, OpenCode, Codex or Gemini CLI.",
      ],
      steps: [
        {
          title: "Enable the bridge",
          instruction:
            "Open Settings → MCP server and turn on Enable local MCP server. The app binds a loopback HTTP server on 127.0.0.1 and writes a per-install token.",
          detail:
            "It prefers port 47271 and picks a free loopback port if that one is taken. Off by default; nothing listens until you enable it.",
        },
        {
          title: "Connect your agents",
          instruction:
            `Under Connect your agents, click Connect for each client you use (Claude Code, Codex, Gemini CLI, OpenCode, Cursor, VS Code, Claude Desktop), then restart it. ${appName()} adds its stdio launcher to that client's own user settings, changing only the apiweave entry. Needs Node.js 20 or newer. For any other client, copy the launcher config from the same page.`,
          detail:
            `The launcher answers the client at once and starts ${appName()} in the tray when it is not running, so the client never marks the server as disconnected. It holds no token. Without Node.js, copy the direct HTTP config instead, and start ${appName()} before the client.`,
        },
        {
          title: "Or add the client configuration by hand",
          instruction:
            "For a client that is not in the list, paste the config into it and restart or reconnect the client.",
          detail:
            "Behind the launcher the transport is Streamable HTTP at /mcp with an Authorization: Bearer <token> header, which the direct HTTP config uses itself. Checked-in templates live under mcp-configs/.",
        },
        {
          title: "Verify the connection",
          instruction:
            "Call server_info from the client to confirm the bridge is reachable and to get the authoring-guide URIs.",
        },
        {
          title: "Discover the surface",
          instruction:
            "Use the client's standard tools/list, resources/list and prompts/list requests. Tool groups cover workspaces, workflows, assertions, projects, environments, node presets, runs, secrets and guides.",
          detail:
            "Do not rely on a fixed tool count; the surface evolves, so tools/list is the authoritative inventory.",
        },
        {
          title: "Read the authoring guides",
          instruction:
            "Have the agent read the apiweave://guide/start-here resource first, then workflow-authoring, placeholders, assertions, diagnostics and redaction.",
          detail:
            "The guides ship inside the desktop bundle, so they work without the docs folder, which is not packaged.",
        },
        {
          title: "Create and run a workflow",
          instruction:
            "Have the agent call workflows_search, then workflows_create or workflows_patch, read the returned diagnosis, and then runs_create. If the run is still going, it calls runs_wait until the status is terminal.",
          detail:
            "Graph writes return a static diagnosis, so a missing edge handle or unaddressable assertion path is visible without firing a live request.",
        },
        {
          title: "Test a feature on its own branch",
          instruction:
            `In a git-tracked workspace, tell the agent to test the feature in ${appName()} on the same branch as your code. It opens or creates that branch, and a notice offers Switch back. Ask it to merge when the code is merged. It cannot delete an unmerged branch.`,
          detail:
            `${appName()} asks before you leave a branch the agent is working on; if you switch anyway, its next change is refused instead of landing on that branch.`,
        },
        {
          title: "Watch agent activity in the app",
          instruction:
            "Observe that an agent-started run appears on the canvas exactly like one you started, with nodes lighting up and the camera following. An agent write to another surface triggers a refetch of the affected list.",
          detail:
            "If the workflow is not the one on screen, the app raises a notice naming it rather than switching your canvas on its own.",
        },
        {
          title: "Know the security boundary",
          instruction:
            "Treat the token like a password. The bridge is loopback-only, requires the token on every request, and accepts browser-originated requests only from a loopback origin. It exposes many read and write tools, but never secret values and no secret write: secret reads return metadata only.",
          detail:
            "Run tools return metadata-only projections, except runs_getNodeResult, which returns the stored request/response evidence of the nodes you name (nodeIds) after the standard secret redaction.",
        },
      ],
      example: {
        caption: "A launcher client configuration (needs Node.js 20+)",
        language: "json",
        code: '{\n  "mcpServers": {\n    "apiweave": {\n      "command": "node",\n      "args": ["LAUNCHER_PATH"]\n    }\n  }\n}',
      },
      expectedResult:
        `The client lists ${appName()}'s tools and can create a workflow, run it, and read its metadata, while every change shows up live in the desktop app.`,
      troubleshooting: [
        {
          title: "The server shows as failed or disconnected",
          instruction:
            `With the direct HTTP config, ${appName()} must be running before the client starts. Switch to the launcher config, which starts ${appName()} itself.`,
        },
        {
          title: "node is not found",
          instruction:
            "The launcher needs Node.js 20 or newer on the PATH the client runs with. If the client does not see it, put Node's full path in the config's command.",
        },
        {
          title: "Connection refused (direct HTTP)",
          instruction:
            `${appName()} must be running and the bridge enabled. Copy the current URL from the MCP server settings page instead of assuming 47271.`,
        },
        {
          title: "401 Unauthorized",
          instruction:
            "The bearer token is missing or stale. Update the client configuration with the token shown in the app.",
        },
        {
          title: "403 Forbidden Origin",
          instruction:
            "A browser or proxy supplied a non-loopback Origin. Connect through a native MCP client or the stdio launcher.",
        },
        {
          title: "A config value comes back as <SECRET>",
          instruction:
            "Intentional: structure is intact and the credential value is withheld. It is why an agent cannot re-apply an existing preset; drag it on the canvas in the app instead.",
        },
        {
          title: "No raw response body",
          instruction:
            "Run tools expose safe metadata only. Inspect the full body in the desktop UI, or call runs_getNodeResult with the node's id in nodeIds.",
        },
      ],
      relatedLessonIds: [
        "embedded-agents",
        "runs-history",
        "secrets",
        "settings",
      ],
      destination: { label: "Configure the MCP server", path: "mcp-server" },
    },
    {
      id: "agent-e2e",
      chapterId: "agents",
      title: "Test end to end with the e2e prompt",
      summary:
        "Hand a connected agent one task and let it build, run and debug the workflows that prove your API works.",
      outcome:
        `You can hand an agent a testing task through the e2e prompt and follow the workflows it builds and runs in ${appName()}.`,
      keywords: [
        "e2e",
        "end to end",
        "apiweave:e2e",
        "mcp__apiweave__e2e",
        "prompt",
        "mcp prompt",
        "slash command",
        "agent",
        "testing",
        "author_assertions",
        "assertions",
        "journey",
      ],
      durationMinutes: 8,
      requiresNetwork: true,
      prerequisites: [
        `An MCP client connected to ${appName()}, or an agent launched from the canvas toolbar.`,
        "A workspace, and an API whose code, spec or description the agent can read.",
      ],
      steps: [
        {
          title: "Connect an agent",
          instruction:
            "Open Settings → MCP server, click Connect for Claude Code or OpenCode under Connect your agents, then restart that client. A CLI that takes MCP wiring is connected when the canvas launches it.",
          detail:
            `The e2e prompt is an MCP prompt, so the client needs ${appName()}'s server. Codex does not show MCP prompts; ask it in plain words instead.`,
        },
        {
          title: "Type the command",
          instruction:
            'In OpenCode, type /apiweave:e2e orders: create, list, cancel in the agent\'s own chat. In Claude Code, type /mcp__apiweave__e2e orders: create, list, cancel. Put a task longer than 200 words in quotes.',
          detail:
            "Claude Code's slash menu lists the prompt as /apiweave:e2e (MCP), but /mcp__apiweave__e2e is the runnable form; that spelling was verified with the Claude Code CLI v2.1.346. With no task the agent asks what to test. A one-word task that reads cut short also gets a question before anything is built.",
        },
        {
          title: "Watch it find the scope",
          instruction:
            `The agent starts from the workspace ${appName()} launched it in, or finds one with workspaces_list. workspaces_map shows the workflows that already exist, with their endpoints, variables and env and secret references, so it extends one before writing another.`,
          detail:
            "It reads your API's routes, handlers, validation and OpenAPI spec for the real paths, fields and status codes, and environments_list and secrets_list for the environment's base URL and the secret names it may use.",
        },
        {
          title: "Let it design the journeys",
          instruction:
            "Each journey becomes a workflow: authenticate once and extract the token, create and read back data while extracting ids, then list or filter, update and delete. It adds an assertion node after every request, and negative cases with expectedStatus.",
          detail:
            "It writes with workflows_create or workflows_patch and fixes every error in the returned diagnosis first, because the diagnosis is static and a run is real HTTP.",
        },
        {
          title: "Watch the run on the canvas",
          instruction:
            "The agent calls runs_create, and the canvas lights up node by node as if you had pressed Run. On a failure it reads workflows_debugContext and then runs_getNodeResult for evidence.",
          detail:
            "A workflow bug, such as a wrong path, body or variable, is fixed and rerun. An API bug keeps its failing assertion and is reported with evidence; the prompt never lets the agent weaken an assertion to turn a run green.",
        },
        {
          title: "Tighten assertions",
          instruction:
            "After a green run, type /apiweave:author_assertions in OpenCode or /mcp__apiweave__author_assertions in Claude Code. The agent turns what you ask for in words into rules, validates and previews them, asks for your approval when the request calls for it, and applies them under a revision guard.",
          detail:
            `The prompt is instruction text only. Your agent does the language-to-rules translation, and ${appName()} validates and saves the result.`,
        },
        {
          title: "Ask in plain words when prompts are missing",
          instruction:
            `If your client shows no slash commands, say it in a sentence: Use ${appName()} to test the orders API end to end: create, list and cancel an order.`,
          detail:
            "The same tools are there; only the reusable prompt text is missing.",
        },
      ],
      example: {
        caption: "Hand the agent a task in OpenCode",
        language: "text",
        code: "/apiweave:e2e orders: create, list, cancel",
      },
      expectedResult:
        "The agent builds or extends the workflows for the task, runs them against your API, reports any API bug with evidence, and leaves the canvas showing either a green journey or an honestly failing assertion.",
      troubleshooting: [
        {
          title: "The agent asks what to test",
          instruction:
            `Type the task after the command: with none, the agent asks for one. If it saw only the first word, update ${appName()} and restart the client, or put the whole task in quotes.`,
        },
        {
          title: "The e2e command does not appear",
          instruction:
            "In Claude Code, type /mcp__apiweave__e2e even if the slash menu shows /apiweave:e2e (MCP); the menu label is not the runnable command. Otherwise the client does not show MCP prompts, or is not connected. Connect it under Settings → MCP server → Connect your agents and restart it, or ask for the test in plain words.",
        },
        {
          title: "The run waits for approval",
          instruction:
            "The workflow sends a stored secret. Answer the dialog, or read the lesson Approve what an agent may run.",
        },
        {
          title: `The agent cannot reach ${appName()}`,
          instruction:
            "Turn on Enable local MCP server in Settings → MCP server, then reconnect the client or launch a new agent session.",
        },
      ],
      relatedLessonIds: ["mcp", "embedded-agents"],
      destination: { label: "Connect your agents", path: "mcp-server" },
    },
    {
      id: "agent-approvals",
      chapterId: "agents",
      title: "Approve what an agent may run",
      summary:
        "Which agent runs ask before they send secrets, what each answer remembers, and how to take an answer back.",
      outcome:
        "You can approve or deny an agent's run, choose how long that answer lasts, and revoke it or rotate the token later.",
      keywords: [
        "approval",
        "approve",
        "agent run",
        "agent runs",
        "secrets",
        "allow once",
        "allow for this session",
        "never ask again",
        "remembered approvals",
        "revoke",
        "skip secret approval",
        "deniedByUser",
        "token",
        "regenerate token",
      ],
      durationMinutes: 6,
      requiresNetwork: true,
      prerequisites: [
        `An agent connected to ${appName()}'s MCP server.`,
        "A workflow that reads at least one stored secret, and a destination you trust for it.",
      ],
      steps: [
        {
          title: "Know which runs ask",
          instruction:
            "Only a run an MCP client starts, whose workflow would send at least one stored secret, waits for you. Runs you start from the app, and agent runs that use no secret, never ask.",
          detail:
            "The wait does not cancel the run: it holds its place, and an unanswered dialog counts as a denial after two minutes.",
        },
        {
          title: "Read the dialog",
          instruction:
            "The native dialog is titled Allow an agent to use your secrets? It names the agent as it reports itself, the workflow, each secret the run would send, and the hosts the requests go to, and it says so when the workflow runs scripts.",
          detail:
            "Every name comes from someone else, so it is quoted as data. A destination is the host when the URL is known before the run, and the URL as written when the run builds it.",
        },
        {
          title: "Choose what the answer remembers",
          instruction:
            `Click Deny to refuse, Allow once for this run, Allow for this session for later runs of the same workflow from that agent until ${appName()} restarts, or Never ask again to keep the answer across restarts.`,
          detail:
            "Deny is the default and the cancel action. A remembered answer asks again as soon as the secrets, destinations or scripts change.",
        },
        {
          title: "Check where the approved run may go",
          instruction:
            "An allowed run may reach only the hosts the dialog listed. A request whose host turns out different when it is sent, such as a URL shown as written, a variable a script or extractor rewrote, or a redirect, fails instead of being sent.",
          detail:
            "The run executes the workflows as they were when you were asked, so an edit made while the dialog is open cannot change where an approved secret goes.",
        },
        {
          title: "Skip the question for every client",
          instruction:
            "Open Settings → MCP server → Agent runs and turn on Skip secret approval for agent runs. It is off by default, and it applies to every connected client at once.",
          detail:
            "The destination limit still applies to each run with the switch on. Leave it off unless you trust every client.",
        },
        {
          title: "Revoke a remembered answer",
          instruction:
            "The same Agent runs card lists Remembered approvals, one row per answer with its workflow, agent, secrets and destinations. Click Revoke to be asked again.",
          detail:
            `Allow for this session answers disappear when ${appName()} restarts; Never ask again answers stay until you revoke them.`,
        },
        {
          title: "Regenerate a leaked token",
          instruction:
            "If the MCP token may have leaked, click Regenerate token… in Settings → MCP server. The old token stops at once and open sessions close.",
          detail:
            `A client on the stdio launcher reads the new token when it reconnects. A direct HTTP config embeds the old one and must be updated, and an agent launched from ${appName()} must be relaunched.`,
        },
      ],
      example: {
        caption: "The dialog an agent-started run raises",
        language: "text",
        code: 'Allow an agent to use your secrets?\n  The agent says it is: "claude-code"\n  Secrets this run would send: API_KEY\n  To: api.shopflow.test\n[Deny] [Allow once] [Allow for this session] [Never ask again]',
      },
      expectedResult:
        "An agent-started run that uses secrets waits for your decision, later runs follow the answer you chose, and you can revoke that answer or rotate the token at any time.",
      troubleshooting: [
        {
          title: "The run fails while you are away",
          instruction:
            "An unanswered dialog is a denial after two minutes. Start the run again when you can answer it.",
        },
        {
          title: "The agent asks again every run",
          instruction:
            "Allow once answers one run only. Choose Never ask again, or turn on Skip secret approval for agent runs.",
        },
        {
          title: "The agent reports deniedByUser",
          instruction:
            "You refused or did not answer. Approve the next run, and tell the agent not to retry a denied one.",
        },
        {
          title: "A request fails because its host is not allowed",
          instruction:
            "The URL resolved to a host the dialog did not list. Check variables, extractors, scripts and redirects, then approve a new run with the right destinations.",
        },
        {
          title: "A client stops authenticating after Regenerate token…",
          instruction:
            `Give a direct HTTP client the new token, or reconnect a launcher-based client, and relaunch any agent started from ${appName()}.`,
        },
      ],
      relatedLessonIds: ["mcp", "embedded-agents", "secrets"],
      destination: { label: "Open MCP server settings", path: "mcp-server" },
    },
  ],
};
