# MCP bridge

An opt-in HTTP server on `127.0.0.1` that exposes the IPC handler registry to local agents. External agents normally reach it through the stdio launcher.

## Bridge

- It calls the same handlers and services as the renderer. It never has its own service implementation and never calls an HTTP endpoint.
- `tools.ts` is an explicit whitelist: a new handler reaches agents only once it is added there. Tests assert that the exclusions stay excluded.
- Read and export tools redact persisted secrets in the response.
- Layout is mandatory for agents: it runs once after the edits, through `workflows_layout` or `pendingLayouts.ts` two minutes later, and has no opt-out.
- The per-install bearer token is the only authentication. It is reused until the user regenerates it in Settings. Requests whose Host is not the loopback listener are refused, and on Linux so is another user's connection (`../web/peer_user.ts`, asked only once the token is right).
- Agents APIWeave launches are given the stdio launcher or no server, never the token. Only a custom agent that names `{url}` or `{token}` is given them: see `../agents/mcp_wiring.ts`.

## Branches

- `branches_status`, `branches_use`, `branches_merge` and `branches_delete` are the only git an agent reaches. All refuse a call with no agent: the user switches branches through the privileged `git:*` calls.
- `AgentBranchGuard` refuses a write when the workspace has left the branch the client works on. A write tool must name its `workspaceId`, or be listed in `UNGUARDED_WRITES`.
- Its checks are synchronous and nothing awaits between a check and the dispatch. From there to the end of the call, the workspace is busy to git.
- `branches_merge` holds nothing, or it would find itself busy: the git service is told the branch it must still be on instead, and settles only a merge that updating from main started.
- The bridge tells `branches_use` and `branches_merge` the branch the guard remembers (`HandlerContext.agentBranch`). They work from it, never from a fresh read of the open branch, and the guard then remembers the branch the result names.
- A client is `?client=` in the MCP URL, else its session id. Only a DELETE forgets one named by the URL. A second session open under one id is another process and gets its own memory. `?session=` (the launcher) only says which launch's branch to start on. A launch named by a session id that has no row has its first write refused once.
- A merge asks the window to settle, then holds its saves only around a step that changes records (`AgentGitCall.hold`), never across a fetch. The push to main is inside a hold, so it is bounded.

## Stdio launcher (`launcher/`)

It builds `apiweave-mcp.cjs`, which an agent runs with its own Node.js (20+). It is a pipe, not a second app:

- It must never open SQLite or call a service, because a second process would then own the data.
- It must not import Electron, and it bundles every dependency, because it runs from userData with no `node_modules`.
- Main copies it into userData on every launch so its path never moves. An AppImage's mount and an install folder both do.
- It answers `initialize` and the four list requests from `mcp-catalog.json`, which `McpHost` writes on every start, and forwards everything else unchanged over loopback HTTP. `server/discover` it answers itself with "method not found": passed on, it would open the app session before the agent has said who it is.
- It starts the app with `--hidden`. `second-instance` ignores that flag, so a running app's window never pops up.
- It sends the token, and anything else from the agent, only over a connection whose server has just proved that it knows the token (`proven_fetch.ts`, `mcpProof` in `contract.ts`). Give the SDK transport `provenFetch`, never an `Authorization` header of its own.
- After a dropped connection it retries a tool call only if the catalog marks the tool `readOnlyHint`, because a write may already have run.

## Connecting external agents (`connect/`)

This writes other applications' configs, so it happens only on a click, and only in the user's config, never a project's.

- `mcp:listAgentConnections`, `connectAgent` and `disconnectAgent` stay off the router behind `requireTrustedSender`: no MCP client may edit another app's files.
- Claude Code and Codex are written only through `claude mcp` and `codex mcp`. Read their files, never write them: `~/.claude.json` is live state, and no TOML editor preserves comments.
- Edit the JSON clients in place with `jsonc-parser`'s `modify`. Re-serializing would destroy the user's comments.
- Codex and OpenCode merge a launch's `apiweave` entry into one of the same name in their own settings, and Codex rejects an entry with both `url` and `command`. `AgentService` therefore asks Codex what it would load (`../agents/mcp_ask.ts`), and `../agents/mcp_wiring.ts` decides what the launch is given and what the person is told. Do not rebuild an agent's search for settings files. OpenCode is not asked: it works its settings out anew at each start and lays a project's over the launch's. Never hand a known agent the address or the token: a project's settings take part in how it reaches a server. `agent_service.test.ts` holds a row for each known agent.

## Checking a change

Run the affected tests as the root `AGENTS.md` describes, and `npm run build:electron` when the launcher changed. If the tool list changed, start `npm run dev`, enable the bridge in that app's Settings, connect an MCP client to the URL and token shown there, and confirm that it lists the expected tools. Do not use the `apiweave` server your client already has: that is the installed app, with the user's real data. A development build prefers port 47272 and refuses **Connect your agents**, which would replace the installed app's entry.
