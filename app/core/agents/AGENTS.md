# Embedded agents

These rules also cover `core/services/agent_service.ts`, `shared/agents/` and the agent dock in the renderer. The PTY host is described in [../../electron/AGENTS.md](../../electron/AGENTS.md).

## Working or waiting

`status` (`starting`, `running`, `exited`, `failed`) is a process fact and does not say whether the agent is busy. That comes from `agent.activity`, which the PTY host derives from its data callback (`PTY_IDLE_AFTER_MS`) and reports only when it changes.

- It is never persisted: it flips several times a minute and would be wrong after a restart.
- `AgentSessionsProvider` keeps it in memory as `busySessionIds`. Unlike every other session event, it does not refresh the list.
- Drive spinners from that flag, not from `status`. A badge that animates for every live session teaches people to ignore it.

## Sessions and resuming

`sessionId` names APIWeave's row. `agentSessionRef` is the CLI's own id for the conversation, and is what makes a finished session resumable.

A row is a conversation, not a run. Resuming reuses the row: `AgentRepository.reviveSession` clears the last outcome and moves `startedAt`. Three things depend on that, and each was a bug first:

- `AgentEventBroker` clears its terminal flag on `agent.started`, or the second run's exit is dropped as a duplicate.
- The PTY host `retire`s an entry before replacing it under the same id, or the old port leaks and the terminal reads a dead channel.
- The dock keys `AgentTerminal` on `sessionId:startedAt`, or React keeps the old xterm on its closed port.

`shared/agents/builtin-agents.ts` declares how each agent's ref is captured: `assign` mints the id and passes it at launch (`--session-id`); `scan` watches the output for a pattern.

- Resume args go immediately after `argv`, before everything else, because for some CLIs resuming is a subcommand (`codex resume <id>`).
- Every flag in that table is a claim about someone else's CLI. Ship only what docs or source confirm, and leave `resumeArgs` empty otherwise. Not offering Resume costs less than an offer that fails while someone is recovering lost work.

## Events after a session ends

`recordProcessEvent` and `AgentRepository.updateSession` refuse to move a row out of `exited` or `failed`. `agent.sessionRef` and `agent.title` are handled before that guard, because an agent that mints its own id prints it as it exits. `AgentEventBroker` drops post-terminal `agent.activity`, but must never drop those two.

## Briefing

APIWeave tells a launched agent what it is attached to. Otherwise the user retypes it every session, and the agent starts by searching the folder for a workflow that was never on disk. There are two carriers:

- **MCP `instructions`** (`core/mcp/guide.ts`) reach every agent in `initialize`. They are static, and every connection pays for them.
- **The session briefing file** (`session_briefing.ts`) carries what only the launch knows: workflow, workspace and folder. It reaches only CLIs with somewhere to put standing instructions, such as Claude Code's `--append-system-prompt-file` or OpenCode's `OPENCODE_CONFIG`.

In OpenCode's generated config (`opencode_config.ts`), the `instructions` array names the briefing by absolute path, because relative paths resolve against the project. OpenCode merges config per server, so the file sets every key of its entry, `enabled` included, to beat an `apiweave` entry in the user's own config. The file never holds the token.

Pass a briefing as a file, never as text in argv. On Windows a `.cmd` shim runs through `cmd.exe /c`, where newlines and `&` are command syntax.

The briefing and the MCP config beside it are per-session scratch in userData, deleted when the session ends and swept at startup. Never write either into the user's repository.
