import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { AgentDefinition } from "@shared/types/AgentDefinition"
import type { AgentAvailability } from "@shared/types/AgentAvailability"
import type { AgentScope } from "@shared/types/AgentScope"
import type { AgentSession } from "@shared/types/AgentSession"
import type { AgentEvent } from "@shared/types/AgentSessionEvent"
import type {
  AgentEmbeddedLaunchRequest,
  AgentLaunchRequest,
  AgentPathResolution,
  AgentRosterEntry,
} from "@shared/types/AgentsBridge"
import type { McpClientConfig } from "@shared/types/McpClientConfig"
import { BUILTIN_AGENTS, DEFAULT_AGENT_KEY } from "@shared/agents/builtin-agents"
import { AgentDefinitionSchema } from "@shared/zod-schemas/AgentDefinitionSchema"
import { detectAgents } from "../agents/agent_detection"
import { cmdWouldInterpret, isBatchShim, ptyArgs, resolveExecutable, searchProgramsOnPathOnly, spawnCommandFor } from "../agents/executable"
import {
  LAUNCHER_SCRATCH,
  launchInExternalTerminal,
  NoTerminalFoundError,
} from "../agents/external_terminal"
import { readCodeHead } from "../git/code_folder"
import {
  MCP_CONFIG_SCRATCH,
  forLauncher,
  renderMcpConfigArgs,
  renderMcpConfigEnv,
  takesAddressInArgs,
  writeAgentMcpConfig,
  type SessionLauncher,
} from "../agents/mcp_config"
import type { AgentRun, CodexEntry } from "../agents/mcp_ask"
import {
  decideMcpWiring,
  decideOwnSettingsWiring,
  type LauncherLookup,
  type McpWiring,
} from "../agents/mcp_wiring"
import { geminiRunsLauncher } from "../agents/gemini_settings"
import {
  BRIEFING_SCRATCH,
  briefingPathFor,
  buildSessionBriefing,
  type AgentBriefingContext,
  renderBriefingArgs,
  writeSessionBriefing,
} from "../agents/session_briefing"
import { OPENCODE_CONFIG_SCRATCH, renderConfigEnv, writeOpenCodeSessionConfig } from "../agents/opencode_config"
import type { PtyLauncher } from "../agents/pty_launcher"
import { NotFoundError, ValidationError } from "../ipc/errors"
import type { AgentRepository, CollectionRepository, WorkflowRepository } from "../repositories"
import type { ScopeResolver } from "./scope_resolver"
import { getLogger } from "../logging/logger"

const log = getLogger("agents")

/**
 * Detection shells out once per agent, so the roster is cached briefly. Short
 * enough that installing an agent and clicking back into Settings shows it,
 * long enough that opening the launch dropdown does not re-probe six binaries.
 * The explicit Refresh button bypasses it outright.
 *
 * Keyed by workspace rather than global, because the roster differs per
 * workspace: one slot would hand a second workspace the first one's rows, and
 * every agent only that workspace knows would fall into the default
 * "not-found" — a confident answer for a probe that never ran.
 */
const AVAILABILITY_TTL_MS = 30_000

/** Everything the service needs from Electron, injected so the service stays testable. */
export interface AgentEnvironment {
  /** Opens the OS directory picker in the main process. `null` when cancelled. */
  readonly pickDirectory: (options: { readonly title: string; readonly defaultPath?: string }) => Promise<string | null>
  /** The folder of the user's code the workspace is linked to, for a scope with none of its own. */
  readonly codeFolder?: (workspaceId: string) => string | undefined
  /** Live MCP bridge config, or `null` when the bridge is not running. */
  readonly getMcpConfig: () => McpClientConfig | null
  /** How to run APIWeave's stdio launcher for an agent started in `cwd`, or what is missing for it. */
  readonly getMcpLauncher?: (cwd: string) => Promise<LauncherLookup | null>
  /** Asks Codex what its own settings hold under `apiweave`. */
  readonly codexEntry?: CodexEntry
  /** The workspace's open and main branch, or null when it has no version history. */
  readonly openBranches?: (workspaceId: string) => { readonly open: string; readonly main: string } | null
  /** Told the branch a launched session's briefing names, so that the branch guard holds the agent to it. */
  readonly bindAgentBranch?: (sessionId: string, workspaceId: string, branch: string) => void
  /** APIWeave's own userData subdirectory for generated agent files. */
  readonly agentFilesDir: string
  /**
   * The PTY host, when there is one. Absent rather than required because the
   * external-terminal half of this feature predates it and still has to work
   * without it: if the native backend cannot load, every path except
   * `launchEmbedded` keeps working, which is the whole reason Phase 2 shipped
   * first.
   */
  readonly pty?: PtyLauncher
}

/**
 * A terminal that has not been laid out yet reports zero columns, and a PTY
 * created with a zero dimension throws inside ConPTY. Clamped rather than
 * rejected: the renderer resizes as soon as it has a layout, so the first
 * geometry only has to be sane.
 */
const MIN_TERMINAL_COLS = 2
const MIN_TERMINAL_ROWS = 1
const MAX_TERMINAL_DIMENSION = 1000

/**
 * Roster, per-project working directories, and launching.
 *
 * Note what this service never accepts: a path or a command. The renderer sends
 * a `workspaceId`, an `agentKey` and a scope; every path is either read from
 * `agent_local_paths` or supplied by the OS directory picker, and every argv is
 * built from the registry. That keeps the existing invariant — "no raw renderer
 * path is ever passed to shell or fs" — intact on a feature whose entire job is
 * arbitrary paths and arbitrary executables.
 */
export class AgentService {
  private availabilityCache = new Map<string, { readonly at: number; readonly items: readonly AgentAvailability[] }>()

  /**
   * The startup sweep runs once, and it has to run before this process writes
   * any scratch file of its own — everything in that directory at that point
   * belongs to a run that is already over. See {@link sweepScratchFiles}.
   */
  private sweptScratch = false

  constructor(
    private readonly agents: AgentRepository,
    private readonly workflows: WorkflowRepository,
    private readonly collections: CollectionRepository,
    private readonly scopeResolver: ScopeResolver,
    private readonly environment: AgentEnvironment,
  ) {}

  // ── roster ──────────────────────────────────────────────────────────────

  async listRoster(workspaceId: string): Promise<readonly AgentRosterEntry[]> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.buildRoster(workspaceId, false)
  }

  async refreshAvailability(workspaceId: string): Promise<readonly AgentRosterEntry[]> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.buildRoster(workspaceId, true)
  }

  /**
   * Save a user-defined agent, or a user's edit of a built-in one.
   *
   * The same door for both, because they are the same row: `effectiveDefinitions`
   * replaces a built-in with the stored row of the same key, so a stored built-in
   * key is an override rather than a second agent claiming the identity — no
   * duplicate for the roster to show and nothing for `launch` to guess between.
   * `isCustom` is what separates them afterwards, and it is derived here rather
   * than taken from the caller: it decides whether removing the row deletes an
   * agent or reverts one, which is not the renderer's to assert.
   *
   * An earlier form refused every built-in key whose row did not already exist.
   * Since this method is the only writer of a row, that row could never exist,
   * so the refusal was total — and it made the override path, the `is_custom`
   * flag and migration 015's stated purpose unreachable. A user whose `claude`
   * lives behind a wrapper script had no way to point the roster at it.
   */
  async saveCustomAgent(workspaceId: string, input: AgentDefinition): Promise<AgentRosterEntry> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const parsed = AgentDefinitionSchema.safeParse(input)
    if (!parsed.success) {
      throw new ValidationError("agent definition is not valid", parsed.error.issues)
    }
    const definition = parsed.data
    const isBuiltinKey = BUILTIN_AGENTS.some((agent) => agent.agentKey === definition.agentKey)
    this.agents.upsertDefinition(workspaceId, { ...definition, isCustom: !isBuiltinKey })
    this.availabilityCache.delete(workspaceId)

    const roster = await this.buildRoster(workspaceId, true)
    const entry = roster.find((row) => row.definition.agentKey === definition.agentKey)
    if (entry === undefined) {
      throw new NotFoundError(`agent ${definition.agentKey} missing after save`)
    }
    return entry
  }

  /**
   * Remove a user-defined agent, or reset an edited built-in to what APIWeave
   * ships.
   *
   * One operation, because the row is the same row: dropping it removes a custom
   * agent from the roster entirely, and for a built-in it uncovers the shipped
   * definition `effectiveDefinitions` was overriding. Reverting has to be
   * possible — the alternative is an edit the user can make and never undo,
   * which is how a wrong `detectCmd` becomes permanent.
   *
   * `NotFoundError` for a built-in with no stored row, which is the honest
   * answer: there is nothing to reset, and the roster only offers the control
   * for a row that exists.
   */
  async deleteCustomAgent(workspaceId: string, agentKey: string): Promise<void> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    if (this.agents.getDefinition(workspaceId, agentKey) === undefined) {
      throw new NotFoundError(`agent ${agentKey} not found`)
    }
    this.agents.deleteDefinition(workspaceId, agentKey)
    // The default is a loose `app_settings` key with no FK to the row it names,
    // so deleting the agent it points at leaves the roster with no default
    // marked at all and `getDefaultAgentKey` reporting a key nothing can launch.
    //
    // Only when the key really left the roster, which a reset does not do: the
    // shipped built-in is still there under the same key, and clearing the
    // default for it would silently move the user's chosen agent to `claude`
    // because they undid an edit.
    const stillOnRoster = BUILTIN_AGENTS.some((agent) => agent.agentKey === agentKey)
    if (!stillOnRoster && this.agents.getDefaultAgentKey(workspaceId) === agentKey) {
      this.agents.clearDefaultAgentKey(workspaceId)
    }
    this.availabilityCache.delete(workspaceId)
  }

  async getDefaultAgentKey(workspaceId: string): Promise<string> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.agents.getDefaultAgentKey(workspaceId) ?? DEFAULT_AGENT_KEY
  }

  async setDefaultAgentKey(workspaceId: string, agentKey: string): Promise<void> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.mustGetDefinition(workspaceId, agentKey)
    this.agents.setDefaultAgentKey(workspaceId, agentKey)
  }

  // ── local paths ─────────────────────────────────────────────────────────

  async resolveLocalPath(workspaceId: string, scope: AgentScope): Promise<AgentPathResolution> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.resolvePathForScope(workspaceId, scope)
  }

  /**
   * The only way a filesystem path enters the system: the picker runs in the
   * main process, so the value comes from the OS rather than from the renderer.
   */
  async chooseLocalPath(workspaceId: string, scope: AgentScope): Promise<string | null> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.assertScopeInWorkspace(workspaceId, scope)
    const current = this.agents.getLocalPath(scope)
    const chosen = await this.environment.pickDirectory({
      title: scope.kind === "project" ? "Choose the project folder" : "Choose the folder for this workflow",
      ...(current === undefined ? {} : { defaultPath: current }),
    })
    if (chosen === null) {
      return null
    }
    this.agents.setLocalPath(scope, chosen)
    return chosen
  }

  async clearLocalPath(workspaceId: string, scope: AgentScope): Promise<void> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.assertScopeInWorkspace(workspaceId, scope)
    this.agents.deleteLocalPath(scope)
  }

  // ── sessions ────────────────────────────────────────────────────────────

  async listSessions(workspaceId: string): Promise<readonly AgentSession[]> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.agents.listSessions(workspaceId)
  }

  /**
   * Launch the agent in the user's own terminal emulator.
   *
   * Recorded as a session even though nothing can be tracked afterwards: the
   * user still wants to see what they launched and where, and Phase 3's
   * embedded sessions land in the same list.
   */
  async launchExternal(request: AgentLaunchRequest): Promise<AgentSession> {
    const prepared = await this.prepareLaunch(request, "external")
    // Refused rather than dropped. `stdin` means "type the prompt into the live
    // terminal once the agent is up", and an external launch hands the process
    // to an emulator APIWeave has no handle on — there is no stdin to write to.
    // Launching anyway would open an agent that silently never received the
    // question the user asked, which reads as the agent ignoring them.
    if (prepared.stdinPrompt !== null) {
      throw new ValidationError(
        `${prepared.definition.name} takes its prompt on stdin, which only the embedded terminal can supply — launch it embedded, or launch it externally without a prompt`,
      )
    }
    // An external session gets an identity too, for the agents that accept one.
    // APIWeave never sees a byte of its output — the emulator forked and took
    // it — so `scan` can never work here, but `assign` does: the id was minted
    // before the process started, so a conversation handed to the user's own
    // terminal can still be picked back up in the dock afterwards.
    const identity = this.sessionIdentityFor(prepared.definition)
    const session = this.createSessionRow(request, prepared, "external", identity)

    try {
      await launchInExternalTerminal({
        executablePath: prepared.executablePath,
        args: this.argsFor(prepared, session.sessionId, identity.args),
        cwd: prepared.cwd,
        env: this.envFor(prepared, session.sessionId),
        scratchDir: this.environment.agentFilesDir,
        sessionId: session.sessionId,
      })
    } catch (error) {
      const message = error instanceof NoTerminalFoundError ? error.message : describeError(error)
      this.agents.updateSession(session.sessionId, { status: "failed", error: message })
      // Nothing was handed to a terminal, so both scratch files can go now —
      // unlike the success path below, where the agent is still using them.
      this.discardSessionScratch(session.sessionId)
      throw new ValidationError(message)
    }

    // An external terminal is fire-and-forget — there is no pid to watch and no
    // exit to wait for, so the session settles immediately rather than sitting
    // at "starting" for ever.
    //
    // Deliberately *not* cleaned up here: the agent this session handed off is
    // still running in the user's terminal and still reading the MCP config
    // file, however terminal the row now looks. Its scratch is reclaimed by the
    // startup sweep, and the launcher script by its own short TTL.
    return noted(
      this.agents.updateSession(session.sessionId, { status: "exited" }) ??
        { ...session, status: "exited" as const },
      prepared,
    )
  }

  /**
   * Launch the agent under a PTY that APIWeave owns.
   *
   * Everything up to the spawn is identical to {@link launchExternal} — same
   * folder resolution, same argv, same MCP wiring — which is deliberate: an
   * embedded session that behaved differently from an external one would make
   * the fallback a different product rather than the same one in another window.
   */
  async launchEmbedded(request: AgentEmbeddedLaunchRequest): Promise<AgentSession> {
    const pty = this.environment.pty
    if (pty === undefined) {
      throw new ValidationError("The embedded terminal is not available — launch in your own terminal instead")
    }
    const prepared = await this.prepareLaunch(request, "embedded")
    const identity = this.sessionIdentityFor(prepared.definition)

    // Written at insert, not after the spawn. A launch that fails — a missing
    // binary, a folder that vanished — still leaves a row that knows which
    // conversation it was for, which is exactly the row a user retries from.
    const session = this.createSessionRow(request, prepared, "embedded", identity)
    // `.cmd`/`.bat` shims cannot be executed directly on Windows, in a PTY any
    // more than anywhere else — see `spawnCommandFor` for how they are escaped.
    // Built after the row exists because the MCP config file is named for the
    // session, which is what gives it an owner that can delete it.
    try {
      // Inside the try: composing a shim's cmd.exe line can refuse a prompt
      // (a line break cannot cross cmd), and that refusal must settle the row.
      const command = spawnCommandFor(
        prepared.executablePath,
        this.argsFor(prepared, session.sessionId, identity.args),
      )
      const pid = await pty.start({
        sessionId: session.sessionId,
        file: command.file,
        args: ptyArgs(command),
        cwd: prepared.cwd,
        env: this.envFor(prepared, session.sessionId),
        cols: clampDimension(request.cols, MIN_TERMINAL_COLS),
        rows: clampDimension(request.rows, MIN_TERMINAL_ROWS),
        // Only for an agent that mints its own id and has somewhere to put it.
        // Null everywhere else, which is what stops the host scanning output it
        // has no question to ask of.
        sessionIdPattern: this.scanPatternFor(prepared.definition, identity.ref),
      })
      // The `stdin` prompt mode, finally implemented. It cannot be an argv
      // entry — that is what `argv`/`flag` are for — so the only place it can
      // go is the PTY, and only once there is a PTY to write to. The trailing
      // newline is the submit: without it the prompt sits on the agent's input
      // line waiting for a keypress nobody will send.
      if (prepared.stdinPrompt !== null) {
        pty.write(session.sessionId, `${prepared.stdinPrompt}\n`)
      }
      return noted(
        this.agents.updateSession(session.sessionId, { status: "running", pid }) ??
          { ...session, status: "running" as const, pid },
        prepared,
      )
    } catch (error) {
      const message = describeError(error)
      this.agents.updateSession(session.sessionId, { status: "failed", error: message })
      this.discardSessionScratch(session.sessionId)
      throw new ValidationError(message)
    }
  }

  /**
   * Run a finished session's conversation again, in the row it is already in.
   *
   * The row is the conversation, not the process. An earlier version of this
   * created a second row per resume — defensible on the grounds that each row
   * recorded one run, and wrong in practice: resuming the same agent three times
   * left three near-identical rows in a list that has no way to show which was
   * which, and the user is looking for the *conversation* they were having, not
   * an audit trail of the processes that hosted it.
   *
   * So the previous run's outcome is overwritten. What survives is what
   * identifies the conversation — `agentSessionRef`, the title, the folder, the
   * scope — and the row goes back to `starting` before the spawn, which is also
   * what lets the ordinary launch machinery record the outcome: `updateSession`
   * pins terminal statuses, so a row left at `exited` could not be moved to
   * `running` by the success path nor to `failed` by the error path.
   *
   * The renderer passes the id of a *row*, never a ref. Resolving the ref here
   * keeps the launch path's rule intact — the renderer sends identifiers, main
   * decides what they mean — so a caller cannot ask APIWeave to hand an
   * arbitrary string to a CLI as its session id.
   */
  async resumeSession(sessionId: string, cols: number, rows: number): Promise<AgentSession> {
    const pty = this.environment.pty
    if (pty === undefined) {
      throw new ValidationError("The embedded terminal is not available — launch in your own terminal instead")
    }
    const previous = await this.mustResolveSession(sessionId)
    const ref = this.requireResumeRef(previous)
    this.assertSessionNotRunning(previous)
    this.assertResumable(previous)
    const scope = this.requireResumeScope(previous)
    const definition = this.mustGetDefinition(previous.workspaceId, previous.agentKey)
    if (definition.resumeArgs.length === 0) {
      throw new ValidationError(`${definition.name} does not support resuming a session`)
    }

    const prepared = await this.prepareLaunch(
      { workspaceId: previous.workspaceId, agentKey: previous.agentKey, scope },
      "embedded",
    )
    const command = spawnCommandFor(
      prepared.executablePath,
      this.argsFor(prepared, sessionId, fillTemplate(definition.resumeArgs, ref)),
    )
    // Cleared before the spawn, not after it: everything below reports through
    // `updateSession`, which will not move a row out of a terminal status. The
    // folder goes back with it, because `prepareLaunch` has just re-resolved it
    // from the scope and the user may have repointed that scope since the last
    // run — see {@link AgentRepository.reviveSession}.
    const revived = this.agents.reviveSession(sessionId, prepared.cwd) ?? previous

    try {
      const pid = await pty.start({
        sessionId,
        file: command.file,
        args: ptyArgs(command),
        cwd: prepared.cwd,
        env: this.envFor(prepared, sessionId),
        cols: clampDimension(cols, MIN_TERMINAL_COLS),
        rows: clampDimension(rows, MIN_TERMINAL_ROWS),
        // Nothing to look for — the id is the one being handed back.
        sessionIdPattern: null,
      })
      return noted(
        this.agents.updateSession(sessionId, { status: "running", pid }) ??
          { ...revived, status: "running" as const, pid },
        prepared,
      )
    } catch (error) {
      const message = describeError(error)
      this.agents.updateSession(sessionId, { status: "failed", error: message })
      this.discardSessionScratch(sessionId)
      throw new ValidationError(message)
    }
  }

  /** Keystrokes. */
  async writeToSession(sessionId: string, data: string): Promise<void> {
    await this.mustResolveSession(sessionId)
    this.environment.pty?.write(sessionId, data)
  }

  async resizeSession(sessionId: string, cols: number, rows: number): Promise<void> {
    await this.mustResolveSession(sessionId)
    this.environment.pty?.resize(
      sessionId,
      clampDimension(cols, MIN_TERMINAL_COLS),
      clampDimension(rows, MIN_TERMINAL_ROWS),
    )
  }

  /** Backpressure, driven by how fast the renderer's terminal can actually parse. */
  async setSessionPaused(sessionId: string, paused: boolean): Promise<void> {
    await this.mustResolveSession(sessionId)
    this.environment.pty?.setPaused(sessionId, paused)
  }

  /**
   * Stop a session on the user's say-so.
   *
   * The row is not marked terminal here. The kill produces a real exit from the
   * PTY host, and {@link recordProcessEvent} is the one place that writes it —
   * two writers for one transition is how a session ends up reporting an exit
   * code it never had.
   */
  async killSession(sessionId: string): Promise<AgentSession> {
    const session = await this.mustResolveSession(sessionId)
    // An external session has nothing here to kill. The pid APIWeave spawned was
    // the emulator's, it was never recorded, and the PTY host has no entry for a
    // session it did not start — so `pty.kill` matched nothing and returned, and
    // the caller was told the agent had been stopped while it kept running. A
    // refusal that says where the agent actually is beats a successful no-op.
    if (session.launchMode === "external") {
      throw new ValidationError(
        "This agent is running in your own terminal window — close that window to stop it",
      )
    }
    this.environment.pty?.kill(sessionId)
    return session
  }

  /**
   * Forget a session row, and the scratch files named after it.
   *
   * Refused while the session is live rather than killing it first: removing the
   * row of a running process orphans that process — nothing would be left to
   * attach to it, stop it, or record its exit — so stopping is the user's
   * explicit second decision, not a side effect of tidying a list.
   */
  async deleteSession(sessionId: string): Promise<void> {
    const session = await this.mustResolveSession(sessionId)
    if (session.status === "starting" || session.status === "running") {
      throw new ValidationError("stop the session before removing it")
    }
    this.agents.deleteSession(sessionId)
    // Not for an external session, whose row says `exited` from the instant the
    // emulator was spawned — the agent it handed off is very likely still
    // running in the user's own terminal, still holding the MCP config this
    // would unlink. Removing the row is the user asking to tidy a list, and it
    // must not reach into a live process to do it. The startup sweep reclaims
    // the file, which is what `launchExternal` already relies on.
    if (session.launchMode !== "external") {
      this.discardSessionScratch(sessionId)
    }
  }

  /**
   * Resolve one session for reading its output, and report whether the PTY host
   * can still serve it — a running process, or an exited one whose replay it
   * retains. Only the first is something to type into.
   */
  async authorizeSessionRead(sessionId: string): Promise<{ readonly session: AgentSession; readonly attachable: boolean }> {
    const session = await this.mustResolveSession(sessionId)
    return { session, attachable: this.environment.pty?.canAttach(sessionId) ?? false }
  }

  /**
   * Persist what the PTY host reported. Called by the composition root, from the
   * broker's subscriber — never by the renderer, which is why it takes no
   * workspace and performs no authorization: the event is APIWeave's own
   * observation of a process it started, not a request.
   */
  recordProcessEvent(event: AgentEvent): void {
    // Nothing to persist, and deliberately so: `agent.activity` describes what
    // the process is doing right now, not what happened to it. Writing it would
    // touch the session table on every burst of output an agent produces, to
    // store a flag that is meaningless the moment this app run ends.
    if (event.kind === "agent.activity") return
    // Handled *before* the terminal guard below, which the status transitions
    // need and these two must not be subject to. An agent that mints its own
    // session id prints it as it exits, so its ref lands on a row that is
    // already `exited` — the guard would drop the one fact that makes that row
    // resumable. Neither field is status, so writing them past the end cannot
    // resurrect anything; `updateSession` pins the status independently.
    if (event.kind === "agent.sessionRef") {
      this.recordSessionRef(event.sessionId, event.ref)
      return
    }
    if (event.kind === "agent.title") {
      this.agents.updateSession(event.sessionId, { title: event.title })
      return
    }
    this.recordTerminalTransition(event)
  }

  /**
   * Persist one of the three status transitions, guarded by the terminal rule.
   *
   * `exited` and `failed` are the end of a row's life. The host can still emit
   * after one — a `agent.failed` for the whole host as it tears down arrives
   * after each child's own `agent.exited`, and a respawned host re-announces
   * ids it remembers — and any of those would otherwise overwrite a real exit
   * code with a generic message, or move a dead session back to `running`.
   * The repository pins the status too; this stops the row being rewritten at
   * all, so `error` and `exitCode` survive as well.
   */
  private recordTerminalTransition(event: AgentEvent): void {
    const session = this.agents.getSession(event.sessionId)
    if (session === undefined || session.status === "exited" || session.status === "failed") {
      return
    }
    switch (event.kind) {
      case "agent.started":
        this.agents.updateSession(event.sessionId, { status: "running", pid: event.pid })
        return
      case "agent.exited":
        this.agents.updateSession(event.sessionId, { status: "exited", exitCode: event.exitCode })
        this.discardSessionScratch(event.sessionId)
        return
      case "agent.failed":
        this.agents.updateSession(event.sessionId, { status: "failed", error: event.message })
        this.discardSessionScratch(event.sessionId)
    }
  }

  /**
   * Record the agent's own session id, once.
   *
   * Refuses to overwrite a ref the row already has, which matters for both ways
   * one arrives. A resumed session is created carrying the ref it is continuing,
   * and the agent will print that same id again — harmless. But an agent asked
   * about its own history will also print *other* sessions' ids, and the host
   * only stops scanning once it has reported a match, so first-write-wins is
   * what keeps a row pointing at its own conversation rather than at whichever
   * id its agent happened to mention last.
   */
  private recordSessionRef(sessionId: string, ref: string): void {
    const session = this.agents.getSession(sessionId)
    if (session === undefined || (session.agentSessionRef ?? null) !== null) {
      return
    }
    this.agents.updateSession(sessionId, { agentSessionRef: ref })
  }

  /**
   * Reclaim scratch files left behind by a previous run of the app.
   *
   * They can hold secrets: the POSIX launcher script carries an `export` line
   * for every variable in the agent's definition, which is where a user puts an
   * API key. None has an owner once the process that wrote it is gone.
   *
   * Safe to call only before this run has written any of its own, which is why
   * it is idempotent and why the launch path calls it through
   * {@link ensureScratchSwept} rather than repeating it: a second sweep would
   * delete the config of a session that is currently running.
   */
  sweepScratchFiles(): number {
    this.sweptScratch = true
    const directory = this.environment.agentFilesDir
    return (
      MCP_CONFIG_SCRATCH.sweep(directory) +
      LAUNCHER_SCRATCH.sweep(directory) +
      BRIEFING_SCRATCH.sweep(directory) +
      OPENCODE_CONFIG_SCRATCH.sweep(directory)
    )
  }

  // ── internals ───────────────────────────────────────────────────────────

  /**
   * The session row both launch paths insert — same columns, same identity
   * semantics; only `launchMode` differs. See {@link sessionIdentityFor} for
   * how `agentSessionRef` arrives.
   */
  private createSessionRow(
    request: AgentLaunchRequest,
    prepared: PreparedLaunch,
    launchMode: "external" | "embedded",
    identity: SessionIdentity,
  ): AgentSession {
    return this.agents.createSession({
      workspaceId: request.workspaceId,
      agentKey: prepared.definition.agentKey,
      launchMode,
      status: "starting",
      cwd: prepared.cwd,
      scopeKind: request.scope.kind,
      scopeId: request.scope.id,
      agentSessionRef: identity.ref,
    })
  }

  /**
   * Everything both launch paths need, resolved and authorized once.
   *
   * Refuses rather than falling back when there is no folder or the folder has
   * gone: an agent started in whatever directory happened to be current would
   * read and edit files the user never pointed it at.
   */
  private async prepareLaunch(request: AgentLaunchRequest, mode: "external" | "embedded"): Promise<PreparedLaunch> {
    await this.scopeResolver.assertWorkspaceVisible(request.workspaceId)
    this.assertScopeInWorkspace(request.workspaceId, request.scope)
    this.ensureScratchSwept()

    const definition = this.mustGetDefinition(request.workspaceId, request.agentKey)
    const resolution = this.resolvePathForScope(request.workspaceId, request.scope)
    if (resolution.localPath === null) {
      throw new ValidationError("No local folder is set for this project — choose one before launching an agent")
    }
    const cwd = resolution.localPath
    if (!isDirectory(cwd)) {
      throw new ValidationError(`The configured folder no longer exists: ${cwd}`)
    }

    const executablePath = resolveExecutable(definition.detectCmd)
    if (executablePath === undefined) {
      throw new ValidationError(`${definition.detectCmd} was not found on PATH`)
    }

    // Read once, before anything is waited for: the briefing and the guard must name the same branch.
    const branches = this.environment.openBranches?.(request.workspaceId) ?? null

    const env = this.launchEnvFor(request, definition)
    const mcp = await this.wiringFor(definition, { executable: executablePath, argv: definition.argv, cwd, env: { ...process.env, ...env } }, mode)

    return {
      definition,
      cwd,
      executablePath,
      promptArgs: promptArgsFor(definition, request.prompt),
      stdinPrompt: stdinPromptFor(definition, request.prompt),
      env,
      mcp,
      briefing: await this.briefingFor(request, definition, cwd, branches, mcp),
      briefedBranch: branches === null ? null : { workspaceId: request.workspaceId, open: branches.open },
    }
  }

  /** How this launch reaches the MCP server. Nothing is asked for an agent that is given nothing. */
  private async wiringFor(definition: AgentDefinition, run: AgentRun, mode: "external" | "embedded"): Promise<McpWiring> {
    const wired = [definition.mcpConfigArgs, Object.keys(definition.mcpConfigEnv), Object.keys(definition.configEnv)].some(
      (carrier) => carrier.length > 0,
    )
    if (!wired) return this.ownSettingsWiring(definition, run)
    if (this.environment.getMcpConfig() === null) return { kind: "none", notice: null }

    const launcher = (await this.environment.getMcpLauncher?.(run.cwd)) ?? null
    const rewritten = forLauncher(definition.mcpConfigArgs, definition.mcpConfigEnv, { command: "", args: [], env: {} })
    // Each is filled in one place only: {url} in arguments, {token} in variables.
    const namesToken =
      rewritten.args.some((value) => value.includes("{url}")) || Object.values(rewritten.env).some((value) => value.includes("{token}"))
    const takesAddress = takesAddressInArgs(definition.mcpConfigArgs)
    const lays = !namesToken && launcher !== null && !("missing" in launcher)
    const wiring = decideMcpWiring({
      // Only Codex merges what it is given into an entry of its own, and only a launcher is given.
      own: lays && takesAddress ? ((await this.environment.codexEntry?.(run)) ?? null) : null,
      launcher,
      namesToken,
      cmdWouldRead:
        lays && takesAddress && mode === "external" && process.platform === "win32" && [launcher.command, ...launcher.args].some(cmdWouldInterpret),
    })
    if (wiring.kind !== "launcher" && wiring.notice !== null) log.warn(`${definition.name}: ${wiring.notice}`)
    return wiring
  }

  /** For an agent that is given nothing: Gemini CLI still has the server where its own settings name it. */
  private async ownSettingsWiring(definition: AgentDefinition, run: AgentRun): Promise<McpWiring> {
    if (definition.expectedProcess !== "gemini" || this.environment.getMcpConfig() === null) return { kind: "none", notice: null }
    const launcher = (await this.environment.getMcpLauncher?.(run.cwd)) ?? null
    return decideOwnSettingsWiring(launcher, (found) => geminiRunsLauncher(run.env, found))
  }

  /**
   * What the agent is told about this session before the user types anything, or
   * null for an agent with nowhere to put it.
   *
   * Built here rather than at spawn time because this is where the scope has
   * just been proved to belong to the workspace — the name below is read back
   * out of the same row that check used, so a briefing can never describe a
   * workflow the caller was not authorized for.
   */
  private async briefingFor(
    request: AgentLaunchRequest,
    definition: AgentDefinition,
    cwd: string,
    branches: AgentBriefingContext["branches"] | null,
    mcp: McpWiring,
  ): Promise<string | null> {
    // Two carriers, not one: argv flags, or a launcher config the launch env
    // points the agent at (OpenCode has flags for neither). An agent with no
    // carrier at all learns what it can from the MCP server's own
    // `instructions`, if it has the server — so null here, not an empty file.
    if (definition.briefingArgs.length === 0 && Object.keys(definition.configEnv).length === 0) {
      return null
    }
    return buildSessionBriefing({
      // Nothing of branches for a workspace with no version history.
      ...(branches ? { branches, codeBranch: (await readCodeHead(cwd)).branch } : {}),
      workspaceId: request.workspaceId,
      scopeKind: request.scope.kind,
      scopeId: request.scope.id,
      scopeName: this.scopeNameFor(request.workspaceId, request.scope),
      cwd,
      codeMap: detectCodeMap(cwd),
      // Telling an agent to reach for tools it was not given is worse than
      // telling it there are none: it spends the session looking for them.
      mcpWired: mcp.kind !== "none",
    })
  }

  /** The workflow's or project's own name, or null when the row has none. */
  private scopeNameFor(workspaceId: string, scope: AgentScope): string | null {
    if (scope.kind === "workflow") {
      return this.workflows.getByIdInWorkspace(scope.id, workspaceId)?.name ?? null
    }
    return this.collections.getById(scope.id)?.name ?? null
  }

  /**
   * The final argv, once there is a session id to name the MCP config after.
   *
   * MCP args go *before* the prompt args and not simply on the end: with
   * `promptMode: "argv"` the prompt is a positional, and every CLI in the roster
   * expects positionals last. Splicing the flags after one would make the prompt
   * look like the flag's value.
   */
  private argsFor(
    prepared: PreparedLaunch,
    sessionId: string,
    sessionArgs: readonly string[] = [],
  ): readonly string[] {
    const briefed = prepared.briefedBranch
    if (briefed !== null) this.environment.bindAgentBranch?.(sessionId, briefed.workspaceId, briefed.open)
    return [
      ...prepared.definition.argv,
      // Immediately after the base argv, ahead of everything else, because for
      // some CLIs resuming is a *subcommand* rather than a flag
      // (`codex resume <id>`) and a subcommand has to be the first word. Flags
      // do not care where they sit; subcommands do, so the stricter position is
      // the one that works for both.
      ...sessionArgs,
      ...this.mcpArgsFor(prepared, sessionId),
      ...this.briefingArgsFor(prepared, sessionId),
      ...prepared.promptArgs,
    ]
  }

  /**
   * Write this session's briefing and return the argv that points the agent at
   * it — empty for an agent whose briefing rides inside a launcher config
   * instead, which still needs the file written, because the config names it
   * by path.
   *
   * Named for the session like the MCP config beside it, and for the same
   * reason: the file has exactly one owner, so something can delete it. Two
   * launches at once would otherwise share a path, and the second would rewrite
   * the first's briefing under it — describing the wrong workflow to an agent
   * that has already been told to trust it.
   */
  private briefingArgsFor(prepared: PreparedLaunch, sessionId: string): readonly string[] {
    if (prepared.briefing === null) {
      return []
    }
    const briefingPath = writeSessionBriefing(this.environment.agentFilesDir, sessionId, prepared.briefing)
    return renderBriefingArgs(prepared.definition.briefingArgs, briefingPath)
  }

  /**
   * The environment this launch hands the child: everything `prepareLaunch`
   * resolved, plus the per-session carriers when the definition names them —
   * the MCP wiring's variables, and the launcher config for an agent that
   * takes its configuration from a file named by one (OpenCode).
   *
   * The briefing path embedded in that config names the file `argsFor` has
   * already written by the time any launch path gets here — every one of them
   * builds argv before the environment, and both writers name the file from
   * the same session id, so there is no order to get wrong between them.
   *
   * The rendered carrier variables go in *under* `prepared.env`, not over it.
   * That env already places the APIWEAVE_* identity keys after the
   * definition's own variables so app-owned names cannot be spoofed, and a
   * `configEnv` or `mcpConfigEnv` template is exactly as user-editable as
   * `env` is — it must not reopen the hole that ordering closes.
   */
  private envFor(prepared: PreparedLaunch, sessionId: string): Readonly<Record<string, string>> {
    const launchers = {
      ...this.mcpEnvFor(prepared, sessionId),
      ...this.agentConfigEnvFor(prepared, sessionId),
    }
    // Also read by the stdio launcher, so that an agent connected through its own
    // config is the same client to the branch guard as the one bound at launch.
    const env = { ...launchers, ...prepared.env, APIWEAVE_SESSION_ID: sessionId }
    // A batch shim, as npm installs an agent, starts `node` by its name in the project folder.
    if (isBatchShim(prepared.executablePath)) searchProgramsOnPathOnly(env)
    return env
  }

  /**
   * The launcher-config carrier half of the environment — see
   * `opencode_config.ts` for the file it names.
   */
  private agentConfigEnvFor(prepared: PreparedLaunch, sessionId: string): Record<string, string> {
    const configEnv = prepared.definition.configEnv
    if (Object.keys(configEnv).length === 0) {
      return {}
    }
    const configPath = writeOpenCodeSessionConfig(
      this.environment.agentFilesDir,
      sessionId,
      prepared.briefing === null ? null : briefingPathFor(this.environment.agentFilesDir, sessionId),
      this.sessionMcp(prepared, sessionId)?.launcher ?? null,
    )
    return renderConfigEnv(configEnv, configPath)
  }

  /**
   * The pattern the host should watch this session's output for, or null.
   *
   * Null once the ref is already known — a resumed session, or an `assign`
   * agent — because there is nothing left to find, and scanning anyway would
   * mean watching every byte of a long session to learn something already on
   * the row. Also null for an agent that cannot resume at all: there is no point
   * capturing an id nothing will ever use.
   */
  private scanPatternFor(definition: AgentDefinition, ref: string | null): string | null {
    if (ref !== null || definition.sessionIdMode !== "scan" || definition.resumeArgs.length === 0) {
      return null
    }
    return definition.sessionIdPattern ?? null
  }

  /**
   * How a *new* launch names its conversation to the agent — the id to store on
   * the row, and the argv that carries it. Resuming composes its own argv from
   * `resumeArgs` and the ref already on the row; see {@link resumeSession}.
   *
   * Two cases, and the split is the whole reason `sessionIdMode` exists: an
   * agent that accepts an id is given one now, so the row is resumable before
   * the process has printed a byte; an agent that mints its own is given nothing
   * and watched instead. An agent with no session concept gets neither.
   */
  private sessionIdentityFor(definition: AgentDefinition): SessionIdentity {
    // The `newSessionArgs` check is not redundant with the mode. Definitions are
    // user-editable, and one that claims `assign` while naming no flag to assign
    // *with* would otherwise store a ref the agent was never told about — a row
    // that offers Resume and reopens a conversation that does not exist.
    if (definition.sessionIdMode === "assign" && definition.newSessionArgs.length > 0) {
      // A UUID rather than this codebase's ULID: Claude Code's `--session-id`
      // documents "must be a valid UUID" and rejects anything else, and no agent
      // is served worse by one.
      const ref = randomUUID()
      return { ref, args: fillTemplate(definition.newSessionArgs, ref) }
    }
    return { ref: null, args: [] }
  }

  /**
   * Both scratch files a session owns, dropped together.
   *
   * Best-effort and silent: every caller is a terminal transition that has
   * already been persisted, and a session must not fail to end because a file
   * was already gone or is held open by a Windows virus scanner. Anything left
   * is reclaimed by {@link sweepScratchFiles} on the next start.
   */
  private discardSessionScratch(sessionId: string): void {
    MCP_CONFIG_SCRATCH.deleteOne(this.environment.agentFilesDir, sessionId)
    LAUNCHER_SCRATCH.deleteOne(this.environment.agentFilesDir, sessionId)
    BRIEFING_SCRATCH.deleteOne(this.environment.agentFilesDir, sessionId)
    OPENCODE_CONFIG_SCRATCH.deleteOne(this.environment.agentFilesDir, sessionId)
  }

  /**
   * The composition root is expected to call {@link sweepScratchFiles} at
   * startup, next to `markOrphanedSessionsFailed`. This is the belt to that
   * braces: a build that forgets the wiring still reclaims stale tokens before
   * it adds another, and the flag guarantees it happens at most once — after
   * this run has written a config, a sweep would delete a live session's.
   */
  private ensureScratchSwept(): void {
    if (this.sweptScratch) {
      return
    }
    this.sweepScratchFiles()
  }

  /**
   * Resolve a renderer-supplied session id to its row, then check *that row's*
   * workspace rather than one the renderer names. `not_found` for an id that
   * does not exist, matching the existence-hiding the scope resolver
   * established.
   */
  private async mustResolveSession(sessionId: string): Promise<AgentSession> {
    const session = this.agents.getSession(sessionId)
    if (session === undefined) {
      throw new NotFoundError(`agent session ${sessionId} not found`)
    }
    await this.scopeResolver.assertWorkspaceVisible(session.workspaceId)
    return session
  }

  /**
   * The conversation ref a resume reopens, or a refusal when the row never
   * recorded one.
   */
  private requireResumeRef(previous: AgentSession): string {
    const ref = previous.agentSessionRef ?? null
    if (ref === null) {
      throw new ValidationError("This session cannot be resumed — no conversation id was recorded for it")
    }
    return ref
  }

  /** Two processes on one conversation both write to its history, and the
   * agent's own store is not built for that. */
  private assertSessionNotRunning(previous: AgentSession): void {
    if (previous.status === "starting" || previous.status === "running") {
      throw new ValidationError("This session is still running")
    }
  }

  /**
   * Resuming means running under a PTY this app owns, which an external row is
   * not and never was.
   *
   * Nothing else here catches it. An external session is `exited` from the
   * instant the emulator is spawned, so {@link assertSessionNotRunning} passes;
   * an `assign` agent minted its ref before the process started, so
   * {@link requireResumeRef} passes too. The resume would then spawn a real PTY
   * under a row that still says `external` — and every consumer of that column
   * would be wrong at once: {@link killSession} refuses to stop a process it is
   * looking straight at, the badge reads "detached", and
   * {@link deleteSession} skips the scratch cleanup for a session that really
   * did own its files. The renderer already hides the control; this is the rule
   * behind the hint.
   */
  private assertResumable(previous: AgentSession): void {
    if (previous.launchMode === "external") {
      throw new ValidationError(
        "This session ran in your own terminal window — launch it embedded to resume the conversation here",
      )
    }
  }

  /** The scope a resume re-launches against, or a refusal when the row has none. */
  private requireResumeScope(previous: AgentSession): AgentScope {
    if (
      previous.scopeKind === null ||
      previous.scopeKind === undefined ||
      previous.scopeId === null ||
      previous.scopeId === undefined
    ) {
      throw new ValidationError("This session cannot be resumed — it was not launched against a project or workflow")
    }
    return { kind: previous.scopeKind, id: previous.scopeId }
  }

  private async buildRoster(workspaceId: string, force: boolean): Promise<readonly AgentRosterEntry[]> {
    const definitions = this.effectiveDefinitions(workspaceId)
    const availability = await this.availabilityFor(workspaceId, definitions, force)
    const defaultKey = this.agents.getDefaultAgentKey(workspaceId) ?? DEFAULT_AGENT_KEY
    const stored = new Map(this.agents.listDefinitions(workspaceId).map((row) => [row.agentKey, row]))

    return definitions.map((definition) => {
      const row = stored.get(definition.agentKey)
      return {
        definition,
        availability:
          availability.find((entry) => entry.agentKey === definition.agentKey) ??
          unknownAvailability(definition.agentKey),
        isCustom: row?.isCustom ?? false,
        // A stored row under a built-in key is that built-in, edited. `isCustom`
        // alone cannot say so — an override stores `false`, and so does a
        // built-in with no row at all — and the two earn different controls, so
        // the distinction is drawn here rather than guessed at in the renderer.
        isOverridden: row !== undefined && !row.isCustom,
        isDefault: definition.agentKey === defaultKey,
      }
    })
  }

  /**
   * Built-ins, with a stored row of the same key replacing it. An override is a
   * full replacement rather than a merge, because a user who edits `detectCmd`
   * to point at a wrapper almost certainly wants their `argv` too.
   */
  private effectiveDefinitions(workspaceId: string): readonly AgentDefinition[] {
    const stored = this.agents.listDefinitions(workspaceId)
    const overrides = new Map(stored.map((row) => [row.agentKey, toDefinition(row)]))
    const builtins = BUILTIN_AGENTS.map((builtin) => overrides.get(builtin.agentKey) ?? builtin)
    const builtinKeys = new Set(BUILTIN_AGENTS.map((builtin) => builtin.agentKey))
    const customs = stored.filter((row) => !builtinKeys.has(row.agentKey)).map(toDefinition)
    return [...builtins, ...customs]
  }

  /**
   * A cache hit is only a hit for the agents that were actually in it.
   *
   * The cache is invalidated on save and delete, but those are not the only ways
   * the definition list changes: a built-in row added by an app update, a
   * workspace switched underneath a warm entry, an override written straight
   * through the repository. Any definition missing from the cached probe used to
   * fall through to a hardcoded `not-found`, which told the user an agent they
   * have installed is not installed — a confident answer for a probe that never
   * ran. Probing just the misses keeps the TTL doing its job (opening the launch
   * dropdown does not re-probe six binaries) while making every row in the
   * result a measured one.
   */
  private async availabilityFor(
    workspaceId: string,
    definitions: readonly AgentDefinition[],
    force: boolean,
  ): Promise<readonly AgentAvailability[]> {
    const cached = this.availabilityCache.get(workspaceId)
    if (force || cached === undefined || Date.now() - cached.at >= AVAILABILITY_TTL_MS) {
      const items = await detectAgents(definitions)
      this.availabilityCache.set(workspaceId, { at: Date.now(), items })
      return items
    }
    const probed = new Set(cached.items.map((entry) => entry.agentKey))
    const missing = definitions.filter((definition) => !probed.has(definition.agentKey))
    return missing.length === 0 ? cached.items : this.probeMissing(workspaceId, cached, missing)
  }

  /**
   * Probe only the definitions a warm cache entry does not cover, and merge
   * the results in — see {@link availabilityFor} for why a hit is not a hit
   * for agents that were never probed.
   *
   * Re-read before publishing. A probe can sit here for seconds per agent, and
   * an explicit Refresh — or the invalidation a save or delete performs — can
   * land inside that window. Writing the pre-await snapshot back would undo
   * the user's refresh and restore rows for a definition they just deleted,
   * with the stale entry then serving the TTL out. Identity, not timestamp:
   * an invalidation removes the entry entirely.
   */
  private async probeMissing(
    workspaceId: string,
    cached: { readonly at: number; readonly items: readonly AgentAvailability[] },
    missing: readonly AgentDefinition[],
  ): Promise<readonly AgentAvailability[]> {
    const fresh = await detectAgents(missing)
    const current = this.availabilityCache.get(workspaceId)
    if (current !== cached) {
      const have = new Set((current?.items ?? []).map((entry) => entry.agentKey))
      return [...(current?.items ?? []), ...fresh.filter((entry) => !have.has(entry.agentKey))]
    }
    // The cache keeps its original timestamp: the newly probed rows are merged
    // in, not treated as a refresh of the ones that were already there, so the
    // TTL still expires when the oldest measurement does.
    const items = [...cached.items, ...fresh]
    this.availabilityCache.set(workspaceId, { at: cached.at, items })
    return items
  }

  private mustGetDefinition(workspaceId: string, agentKey: string): AgentDefinition {
    const definition = this.effectiveDefinitions(workspaceId).find((entry) => entry.agentKey === agentKey)
    if (definition === undefined) {
      throw new NotFoundError(`agent ${agentKey} not found`)
    }
    return definition
  }

  /**
   * Workflow override first, then the project the workflow belongs to, then
   * the workspace's code folder. The
   * two-level lookup is what makes monorepos work: the project maps to the
   * repository and a workflow may map to a sub-package inside it.
   */
  private resolvePathForScope(workspaceId: string, scope: AgentScope): AgentPathResolution {
    this.assertScopeInWorkspace(workspaceId, scope)

    const own = this.agents.getLocalPath(scope)
    if (own !== undefined) {
      return { localPath: own, source: scope.kind === "workflow" ? "workflow" : "project" }
    }
    const collectionId = scope.kind === "workflow" ? this.workflows.getByIdInWorkspace(scope.id, workspaceId)?.collectionId : undefined
    const inherited = collectionId ? this.agents.getLocalPath({ kind: "project", id: collectionId }) : undefined
    if (inherited !== undefined) return { localPath: inherited, source: "project" }

    const folder = this.environment.codeFolder?.(workspaceId)
    return folder === undefined ? { localPath: null, source: "none" } : { localPath: folder, source: "workspace" }
  }

  /**
   * A scope id is renderer-controlled, so it is proved to belong to the
   * workspace the caller was authorized against before it is used as a key into
   * the path table — otherwise `{kind:"project", id:<someone else's>}` would
   * read, and overwrite, a path outside the authorized workspace.
   */
  private assertScopeInWorkspace(workspaceId: string, scope: AgentScope): void {
    if (scope.kind === "workflow") {
      if (this.workflows.getByIdInWorkspace(scope.id, workspaceId) === undefined) {
        throw new NotFoundError("workflow not found")
      }
      return
    }
    const collection = this.collections.getById(scope.id)
    if (collection === undefined || collection.workspaceId !== workspaceId) {
      throw new NotFoundError(`project ${scope.id} not found`)
    }
  }

  /** What one session's entry is written from, or null when it is given none. */
  private sessionMcp(prepared: PreparedLaunch, sessionId: string): SessionMcp | null {
    const config = this.environment.getMcpConfig()
    const wiring = prepared.mcp
    if (config === null || wiring.kind === "none") return null
    return {
      // Who the agent is to the branch guard, across the MCP sessions the app drops.
      config: { ...config, url: `${config.url}?client=${sessionId}` },
      launcher: wiring.kind === "launcher" ? { ...wiring.launcher, env: { APIWEAVE_SESSION_ID: sessionId } } : null,
    }
  }

  /**
   * Hand the agent APIWeave's own MCP bridge, so it can read the workflow, run
   * it, and ask for a diagnosis without the user editing a config file first.
   *
   * Silently skipped when the bridge is off or the agent does not take the
   * flags — a launch that works without MCP beats an error that blocks it.
   *
   * The file is written by whichever half's own templates name it: the argv
   * half here for a `--mcp-config {path}`, the env half in
   * {@link mcpEnvFor} for a settings-file variable. An agent whose templates
   * name neither (Codex takes its server as settings in argv)
   * gets no file at all — scratch with no reader is still scratch to keep
   * honest.
   */
  private mcpArgsFor(prepared: PreparedLaunch, sessionId: string): readonly string[] {
    const { definition } = prepared
    if (definition.mcpConfigArgs.length === 0) {
      return []
    }
    const mcp = this.sessionMcp(prepared, sessionId)
    if (mcp === null) {
      return []
    }
    const { config, launcher } = mcp
    const args = launcher === null ? definition.mcpConfigArgs : forLauncher(definition.mcpConfigArgs, {}, launcher).args
    // One file per session. A single shared `apiweave.json` meant two
    // simultaneous launches raced on one path — the second overwrote the token
    // the first had already been handed — and left a live bearer token on disk
    // with no owner to delete it.
    const configPath = args.some((argument) => argument.includes("{path}"))
      ? writeAgentMcpConfig(this.environment.agentFilesDir, sessionId, launcher)
      : ""
    return renderMcpConfigArgs(args, configPath, config)
  }

  /**
   * The environment half of the MCP wiring — the config file's path for agents
   * that take their MCP servers from a settings file named by a variable
   * rather than a flag, and the token where a custom agent's own variables
   * name it.
   *
   * Merged under `prepared.env` by {@link envFor}, for the same anti-spoof
   * reason the launcher-config carrier is: these templates are user-editable.
   */
  private mcpEnvFor(prepared: PreparedLaunch, sessionId: string): Record<string, string> {
    const { definition } = prepared
    if (Object.keys(definition.mcpConfigEnv).length === 0) {
      return {}
    }
    const mcp = this.sessionMcp(prepared, sessionId)
    if (mcp === null) {
      return {}
    }
    const { config, launcher } = mcp
    const env =
      launcher === null ? definition.mcpConfigEnv : forLauncher(definition.mcpConfigArgs, definition.mcpConfigEnv, launcher).env
    const configPath = Object.values(env).some((value) => value.includes("{path}"))
      ? writeAgentMcpConfig(this.environment.agentFilesDir, sessionId, launcher)
      : ""
    return renderMcpConfigEnv(env, configPath, config)
  }

  /**
   * The environment the launch hands the child: the definition's own configured
   * variables, plus which workflow the session is about — read by MCP tools and
   * by the agent itself.
   *
   * The definition's env goes in first and the APIWEAVE_* variables after it,
   * so the app-owned keys always win: they name the session's identity, and a
   * custom agent reusing one must not be able to spoof it.
   */
  private launchEnvFor(request: AgentLaunchRequest, definition: AgentDefinition): Record<string, string> {
    const env: Record<string, string> = { ...definition.env }
    env["APIWEAVE_WORKSPACE_ID"] = request.workspaceId
    if (request.scope.kind === "workflow") {
      env["APIWEAVE_WORKFLOW_ID"] = request.scope.id
    } else {
      env["APIWEAVE_PROJECT_ID"] = request.scope.id
    }
    return env
  }
}

/** What one session's templates are filled from: the launcher, or what the agent's own settings name. */
interface SessionMcp {
  readonly config: McpClientConfig
  readonly launcher: SessionLauncher | null
}

/** What a launch calls its conversation: the id to store, and the argv carrying it. */
interface SessionIdentity {
  readonly ref: string | null
  readonly args: readonly string[]
}

/** Substitute the session id into a definition's argv template. */
function fillTemplate(template: readonly string[], id: string): readonly string[] {
  return template.map((part) => part.replaceAll("{id}", id))
}

/**
 * The resolved, authorized launch — shared by the external and embedded paths.
 *
 * Note that it carries argv *fragments* rather than the finished argv: the MCP
 * config and the briefing are both files named for the session, and the session
 * row does not exist until after everything here has been resolved and
 * validated. `AgentService.argsFor` assembles the pieces once there is an id.
 */
interface PreparedLaunch {
  readonly definition: AgentDefinition
  readonly cwd: string
  readonly executablePath: string
  /** The prompt as argv, when the agent's mode puts it there. Always last. */
  readonly promptArgs: readonly string[]
  /** The prompt to type into the PTY, for `promptMode: "stdin"`. */
  readonly stdinPrompt: string | null
  readonly env: Readonly<Record<string, string>>
  readonly mcp: McpWiring
  /**
   * The session briefing, or null for an agent with no flag to carry one. The
   * text and not the path: writing the file needs a session id, and the point of
   * this type is everything that is known before there is one.
   */
  readonly briefing: string | null
  /** The branch that briefing names; null when it names none. */
  readonly briefedBranch: { readonly workspaceId: string; readonly open: string } | null
}

/** The session as the launch answers it, with what its person is told. */
function noted(session: AgentSession, { mcp }: PreparedLaunch): AgentSession {
  return mcp.kind !== "launcher" && mcp.notice !== null ? { ...session, notice: mcp.notice } : session
}

function clampDimension(value: number, minimum: number): number {
  if (!Number.isFinite(value)) {
    return minimum
  }
  return Math.min(MAX_TERMINAL_DIMENSION, Math.max(minimum, Math.floor(value)))
}

/** Gemini CLI skips a settings file that root does not own, so a saved copy of this template only makes it complain. */
function withoutSkippedFile(env: Record<string, string>): Record<string, string> {
  const { GEMINI_CLI_SYSTEM_SETTINGS_PATH: file, ...rest } = env
  return file === "{path}" ? rest : env
}

function toDefinition(stored: AgentDefinition): AgentDefinition {
  return {
    agentKey: stored.agentKey,
    name: stored.name,
    detectCmd: stored.detectCmd,
    argv: stored.argv,
    expectedProcess: stored.expectedProcess ?? null,
    env: stored.env,
    promptMode: stored.promptMode,
    promptFlag: stored.promptFlag ?? null,
    mcpConfigArgs: stored.mcpConfigArgs,
    mcpConfigEnv: withoutSkippedFile(stored.mcpConfigEnv),
    briefingArgs: stored.briefingArgs,
    configEnv: stored.configEnv,
    unsupportedPlatforms: stored.unsupportedPlatforms,
    installUrl: stored.installUrl ?? null,
    // This function is an explicit field list rather than a spread, which is
    // what keeps a stored row's extra columns out of a definition — and is also
    // how a field added to `AgentDefinition` gets silently dropped on the way
    // out of the database. These four are how a session is resumed, so dropping
    // them left every stored agent unable to resume while the shipped roster
    // could, which is the kind of difference that looks like a database bug.
    sessionIdMode: stored.sessionIdMode,
    newSessionArgs: stored.newSessionArgs,
    resumeArgs: stored.resumeArgs,
    sessionIdPattern: stored.sessionIdPattern ?? null,
  }
}

function promptArgsFor(definition: AgentDefinition, prompt: string | undefined): readonly string[] {
  if (prompt === undefined || prompt.length === 0) {
    return []
  }
  switch (definition.promptMode) {
    case "argv":
      return [prompt]
    case "flag":
      return definition.promptFlag === null || definition.promptFlag === undefined
        ? []
        : [definition.promptFlag, prompt]
    // `stdin` is typed into the PTY after the spawn — see `stdinPromptFor` and
    // `launchEmbedded`; `none` has nowhere to put it at all.
    case "stdin":
    case "none":
      return []
  }
}

/**
 * The prompt only when it is going to be typed, so the two launch paths can each
 * decide what that means: the embedded one writes it into the PTY, the external
 * one refuses the launch rather than dropping it.
 */
function stdinPromptFor(definition: AgentDefinition, prompt: string | undefined): string | null {
  if (definition.promptMode !== "stdin" || prompt === undefined || prompt.length === 0) {
    return null
  }
  return prompt
}

/**
 * Structural fallback only. `availabilityFor` now probes any definition the
 * cached roster does not cover, so every row comes back measured — this exists
 * because `find` returns `undefined` in the type system, not because a real
 * roster can reach it. The detail says so rather than claiming the binary was
 * looked for and missing.
 */
function unknownAvailability(agentKey: string): AgentAvailability {
  return {
    agentKey,
    state: "not-found",
    resolvedPath: null,
    detail: "Availability has not been checked yet — use Refresh",
    checkedAt: Date.now(),
  }
}

/**
 * What the folder offers for learning the API under test, by path alone: the
 * briefing carries a pointer, never a byte of the repository's own content.
 */
function detectCodeMap(cwd: string): "graph" | "tool" | "none" {
  if (fs.existsSync(path.join(cwd, "graphify-out", "graph.json"))) return "graph"
  return resolveExecutable("graphify") === undefined ? "none" : "tool"
}

function isDirectory(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isDirectory()
  } catch {
    return false
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
