// fallow-ignore-file code-duplication -- the privileged calls are a routing table: every row names a channel and forwards to its service, so rows clone each other and those of the other modules that register channels, as in main.ts
import path from "node:path"
import type { WorkspaceGitMode } from "@shared/types/WorkspaceGitMode"
import type { IpcRouter } from "../ipc/index"
import { emitRunProgress } from "../ipc/register"
import type { InterfaceClient } from "../web"
import { registerAllHandlers, type HandlerDeps } from "../ipc/handlers"
import type { InitializedDatabase } from "../db"
import { canonicalizeExistingWorkflows } from "../db/canonicalize_existing_workflows"
import { registerStorageHandlers } from "./storage"
import { registerScheduleHandlers } from "./schedule"
import { ProjectScheduleService } from "../services/project_schedule_service"
import type { ProjectRun } from "@shared/types/ProjectRun"
import {
  AgentRepository,
  AgentRunApprovalRepository,
  AppSettingsRepository,
  CollectionRepository,
  EnvironmentRepository,
  NodePresetRepository,
  RecordingOutboxRepository,
  RunArtifactRepository,
  RunRepository,
  RunRetentionRepository,
  StorageSettingsRepository,
  ProjectRunRepository,
  ProjectScheduleRepository,
  SecretRepository,
  SnapshotRepository,
  WorkflowRepository,
  WorkspaceGitRepository,
  WorkspaceRepository,
} from "../repositories"
import type { GitSyncService } from "../git/git_sync_service"
import type { HostCliService } from "../git/accounts/host_cli_service"
import { createGitSync, IMPORTED_DOMAINS } from "./git_sync"
import type { PrivilegedCalls } from "./privileged_calls"
import { RecordingHolder } from "./recording_holder"
import {
  ScopeResolver,
  type ScopeExistence,
  WorkspaceService,
  CollectionService,
  WorkflowService,
  AssertionAuthoringService,
  WorkflowAnalysisService,
  EnvironmentService,
  NodePresetService,
  RunService,
  RunInputChecker,
  secretStateOf,
  type RunInputGate,
  ProjectRunService,
  RunFilmService,
  RunOverviewService,
  SecretService,
  ProjectExportService,
  ImportService,
  OAuthService,
  NetworkSettingsService,
  BrowserSettingsService,
  CanvasSettingsService,
  BrowserRecordingService,
  GrpcDiscoveryService,
  StorageService,
  OnboardingService,
} from "../services"
import { replayToNode } from "../services/browser_replay"
import { RunScheduler, RunEventBroker, SafeHttp, DynamicFunctions, ProjectRunner } from "../runner"
import type { SchedulerDeps } from "../runner/scheduler"
import type { AppHandlerDeps } from "../ipc/handlers/app"
import type { RunInputsRefusal } from "@shared/types/RunInputsRefusal"
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import { detectInstalledBrowsers } from "../runner/browser/detect"
import { installedFirefox } from "../runner/browser/installed_firefox"
import { WallClockProvider, CryptoRandomProvider } from "../runner/harness/providers"
import { AgentBranchGuard } from "../mcp"
import type { PendingLayouts } from "../mcp/pendingLayouts"
import type { WorkflowChangedEvent } from "@shared/types/WorkflowChangedEvent"
import type { AgentWriteEvent } from "@shared/types/AgentWriteEvent"
import type { RunFinishedEvent } from "@shared/types/RunFinishedEvent"
import type { OAuthTokenRequest } from "@shared/types/OAuthTokenRequest"
import {
  AGENT_WRITE_CHANNEL,
  BROWSER_CHANNELS,
  GIT_AGENT_BRANCH_CHANNEL,
  GIT_STATUS_CHANGED_CHANNEL,
  NETWORK_CHANNELS,
  OAUTH_CHANNELS,
  PROJECT_RUN_CHANGED_CHANNEL,
  RUN_FINISHED_CHANNEL,
  RUN_STARTED_CHANNEL,
  WORKFLOW_CHANGED_CHANNEL,
} from "../ipc/channels"
import { getLogger } from "../logging/logger"
import type { BrowserLaunchSettings } from "../runner/browser/session"
import { browserNetwork } from "../runner/browser/network"
import type { NetworkConfig } from "../runner/network"
import type { DatabaseUsage } from "../db/usage"
import type { BranchHandlerDeps } from "../ipc/handlers/branches"

/** What the core asks of whoever runs it. */
export interface CoreOptions {
  readonly database: InitializedDatabase
  /** Clones and installed browsers live here. */
  readonly userData: string
  /** The built `git-worker.cjs`. */
  readonly gitWorkerFile: string
  readonly logsDir: string
  readonly version: string
  readonly isNewProfile: boolean
  readonly setLogRetentionDays: (days: number) => void
  readonly readStorageUsage: (databasePath: string) => Promise<DatabaseUsage>
  /** The key that opens the stored secrets, or null to stop the start. */
  readonly openSecretsKey: (secrets: SecretRepository) => Uint8Array | null
  readonly appHandlers: AppHandlerDeps
  readonly ipcRouter: IpcRouter
  readonly calls: PrivilegedCalls
  /** One event to every open interface. */
  readonly publishToClients: (channel: string, value: unknown) => void
  readonly openExternal: (url: string) => Promise<void>
  /** Brings the interface that asked back to the front. */
  readonly focusClient: (client: InterfaceClient) => void
  readonly machine: () => WorkflowBrowserSettings
  readonly allowFiles: (workspaces: WorkspaceRepository) => NonNullable<SchedulerDeps["allowFiles"]>
  /** The mode a workspace's history starts in, `auto` when absent. */
  readonly gitStart?: WorkspaceGitMode
  /** False: an interface may name no certificate file on this computer. */
  readonly certificatePaths: boolean
  /** The scheduler's, for a host whose browsers are elsewhere. */
  readonly mayTellAbout?: NonNullable<SchedulerDeps["mayTellAbout"]>
  /** The user's git accounts. Null: history runs as the user's own git does, and `gh` and `glab` never run. */
  readonly hostCli: HostCliService | null
  /** Aborting cancels every run and any sign-in that is waiting. */
  readonly stop?: AbortSignal
  /** For a host that can tell the person: a scheduled run ended `failed`. */
  readonly scheduledRunFailed?: (projectRun: ProjectRun, projectName: string) => void
  /** For a host with coding agents. Without them an agent's run may use no secret, and the router has no agent tools. */
  readonly agents?: {
    readonly approveRun: NonNullable<SchedulerDeps["approveAgentRun"]>
    readonly runRefused: (refusal: RunInputsRefusal, agent: string) => void
    readonly withWindowEdits: BranchHandlerDeps["withWindowEdits"]
  }
}

export type Core = NonNullable<ReturnType<typeof createCore>>

const bootstrapLog = getLogger("bootstrap")

/** Logs `describe(count)` when a startup sweep found something to report. */
export function reportCount(
  log: ReturnType<typeof getLogger>,
  count: number,
  describe: (count: number) => string,
): void {
  if (count > 0) log.info(describe(count))
}

/** Applies the saved network settings; one that no longer loads leaves the defaults in place. */
function applySavedNetwork(
  settings: NetworkSettingsService,
  apply: (config: NetworkConfig) => void,
): void {
  try {
    apply(settings.config())
  } catch (error) {
    bootstrapLog.warn(`network settings not applied: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * The repositories, services and runner over an open database, their handlers on
 * the router, and the calls every host of the interface has. Null when
 * `openSecretsKey` says to stop.
 */
// fallow-ignore-next-line complexity -- the composition root: one thing built after another.
export function createCore(options: CoreOptions) {
  const {
    database, userData, gitWorkerFile, logsDir, version, isNewProfile, setLogRetentionDays, readStorageUsage, openSecretsKey, appHandlers,
    ipcRouter, calls, publishToClients, openExternal, focusClient, machine, allowFiles, mayTellAbout, hostCli, stop, agents: agentHost,
  } = options
  const publishDataRefresh = (event: AgentWriteEvent): void => publishToClients(AGENT_WRITE_CHANNEL, event)
  let gitSync: GitSyncService | null = null
  let pendingLayouts: PendingLayouts | null = null
  let scheduler: RunScheduler | null = null

  // One-shot in-place rewrite: any workflow row persisted before the
  // strict canonical-node schema landed is rewritten so its http-request
  // KV fields (headers/cookies/queryParams/pathVariables) become
  // `KeyValuePair[]`. Idempotent — rows already canonical are skipped, so
  // running on every startup costs only the graph_json read of (tens to
  // hundreds of) workflow rows.
  const canonicalised = canonicalizeExistingWorkflows(database.kvStore)
  reportCount(bootstrapLog, canonicalised, (n) => `canonicalised ${n} workflow graph(s) to KeyValuePair[] form`)

  // Repositories — the only DB touchpoint. Every write to a workspace's
  // content is also reported to git sync, which commits it in auto mode.
  const noteWorkspaceWrite = (workspaceId: string): void => gitSync?.workspaceChanged(workspaceId)
  const workspaces = new WorkspaceRepository(database.kvStore, noteWorkspaceWrite)
  // One broadcast for every workflow write, wherever it came from: renderer
  // saves, MCP tools and imports all go through the repository.
  const sendWorkflowChanged = (event: WorkflowChangedEvent): void => {
    gitSync?.workflowChanged(event)
    publishToClients(WORKFLOW_CHANGED_CHANNEL, event)
  }
  const workflows = new WorkflowRepository(database.kvStore, sendWorkflowChanged)
  // Settings > Storage. Read by the run repository on every prune, so a saved limit applies at once.
  const storageSettings = new StorageSettingsRepository(database.kvStore)
  const runs = new RunRepository(database.kvStore, () => storageSettings.read())
  const { databasePath } = database
  const storageService = new StorageService({
    settings: storageSettings,
    retention: new RunRetentionRepository(database.kvStore),
    database: database.database,
    databasePath,
    logsDirectory: logsDir,
    setLogRetention: setLogRetentionDays,
    readDatabaseUsage: () => readStorageUsage(databasePath),
    // The domain every run list already reloads on.
    onRunsDeleted: () => publishDataRefresh({ domain: "workflows", action: "clearRunHistory" }),
    log: (message) => bootstrapLog.warn(message),
  })
  const runArtifacts = new RunArtifactRepository(database.kvStore)
  const environments = new EnvironmentRepository(database.kvStore, noteWorkspaceWrite)
  const collections = new CollectionRepository(database.kvStore, noteWorkspaceWrite)
  const nodePresets = new NodePresetRepository(database.kvStore, noteWorkspaceWrite)
  const snapshots = new SnapshotRepository(database.kvStore)
  const agents = new AgentRepository(database.kvStore)
  const workspaceGit = new WorkspaceGitRepository(database.kvStore)
  // Keeps agents' writes on the branch they work on; see `AgentBranchGuard`.
  const agentGuard = new AgentBranchGuard({
    openBranch: (workspaceId) => workspaceGit.get(workspaceId)?.branch ?? null,
    workflowName: (workflowId) => workflows.getById(workflowId)?.name ?? null,
    launches: agents,
  })
  const secretStore = new SecretRepository(database.kvStore)
  const appSettings = new AppSettingsRepository(database.kvStore)
  const agentRunApprovals = new AgentRunApprovalRepository(database.kvStore)
  // Auth seam: single-owner always-allow.
  const existence: ScopeExistence = {
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  }
  const scopeResolver = new ScopeResolver(existence)

  // Keyfile: the persisted master KEK that deterministically derives the
  // sealed-box private seed. Seeded once on first run; read thereafter, and
  // sealed by the OS keychain where there is one. Lose it and every stored
  // secret is orphaned (intentional — never auto-regenerate).
  const masterKek = openSecretsKey(secretStore)
  if (masterKek === null) return null
  // Its timers start only once nothing can refuse the start: a host that was refused has nothing to stop them with.
  storageService.start()
  const secretService = new SecretService(secretStore, scopeResolver, environments, masterKek)

  // Runner: in-process scheduler drives the executor.
  const clock = new WallClockProvider()
  const rng = new CryptoRandomProvider()
  const http = new SafeHttp()
  // Settings > Network (proxy, trusted CAs, client certificates). A saved
  // setting that no longer loads (a certificate file moved) leaves the
  // defaults in place; the Network page shows the problem.
  const networkSettings = new NetworkSettingsService(appSettings, masterKek, options.certificatePaths)
  // What requests use now, kept for the browser: a page goes through the same
  // proxy and presents the same client certificates.
  let networkConfig: NetworkConfig = {}
  const applyNetwork = (config: NetworkConfig): void => {
    http.configure(config)
    networkConfig = config
  }
  applySavedNetwork(networkSettings, applyNetwork)
  // Settings > Browser: which installed browser a run drives and whether it
  // is visible. Read on every launch, so a change applies to the next run.
  const browserSettings = new BrowserSettingsService(appSettings)
  // Settings > Canvas > Default layout: read by every write that arranges without naming one.
  const canvasSettings = new CanvasSettingsService(appSettings)
  const defaultLayout = () => canvasSettings.get().defaultLayout
  const browsersDir = path.join(userData, "browsers")
  /** The browser, proxy and client certificates every run, recording and replay starts with; each decides whether it is shown. */
  const browserLaunch = (): Omit<BrowserLaunchSettings, "headless"> => {
    const { channel } = browserSettings.get()
    // Only an explicit Firefox needs the app-installed path; loading
    // Playwright for a run that uses Automatic would undo its lazy load.
    const firefoxPath = channel === "firefox" ? installedFirefox(browsersDir) : undefined
    return {
      ...(channel === undefined ? {} : { channel }),
      ...browserNetwork(networkConfig),
      ...(firefoxPath === undefined ? {} : { firefoxPath }),
    }
  }
  const functions = new DynamicFunctions(clock, rng)
  // Single run-event broker: the scheduler publishes raw transitions; the
  // broker stamps seq/ts and fans out to the renderer (IPC) and MCP sessions.
  const runEvents = new RunEventBroker({ now: () => clock.isoNow() })
  runEvents.subscribe((event) => {
    emitRunProgress({ send: publishToClients }, event)
    // Every run's opening event, on an unkeyed channel: the per-run topic
    // above can only be subscribed to by whoever already knows the runId,
    // which is only ever the caller of `runs.create`. A run an agent started
    // over MCP has no such caller in the renderer, so this is the only way a
    // canvas learns it should be showing one. The workflow identity is
    // resolved here because `run.started` does not carry it.
    if (event.kind !== "run.started" && event.kind !== "run.finished") return
    const identity = runs.getEventIdentity(event.runId)
    if (identity === undefined) return
    if (event.kind === "run.started") {
      publishToClients(RUN_STARTED_CHANNEL, identity)
    } else {
      publishToClients(RUN_FINISHED_CHANNEL, {
        ...identity,
        status: event.status,
      } satisfies RunFinishedEvent)
    }
  })
  const resolveSecret: NonNullable<SchedulerDeps["resolveSecret"]> = (name, chain) =>
    secretService.resolvePlaintext(name, chain).then((r) => ({ plaintext: r.plaintext, scopeType: r.scopeType }))
  scheduler = new RunScheduler({
    runs,
    workflows,
    environments,
    http,
    functions,
    clock,
    rng,
    resolveSecret,
    // One OAuth 2.0 token cache for the app session: client-credentials
    // tokens are reused across runs until they near expiry.
    oauthTokens: new Map(),
    snapshots,
    // A failed browser step's screenshot (migration 033) is stored by the
    // executor's evidence path and read back by `runs.getArtifact`.
    saveArtifact: (artifact) => runArtifacts.save(artifact),
    keepFootage: () => storageSettings.read().keepFootage,
    // Settings > Browser, read at launch. The scheduler forces headless for an
    // agent-started run, so `showBrowser` only ever affects the user's own.
    browser: () => ({ ...browserLaunch(), headless: !browserSettings.get().showBrowser }),
    saveSecret: async (name, value, scope) => {
      await secretService.storePlaintext(scope.workspaceId, { ...scope, name, value, label: "OAuth 2.0 token" })
    },
    emitProgress: (runId, event) => runEvents.publish(runId, event),
    allowFiles: allowFiles(workspaces),
    ...(mayTellAbout === undefined ? {} : { mayTellAbout }),
    agentRunApprovals,
    ...(agentHost === undefined ? {} : { approveAgentRun: agentHost.approveRun }),
    ...(stop === undefined ? {} : { stop }),
  })

  const interrupted = scheduler.reconcileOnStartup()
  reportCount(bootstrapLog, interrupted, (n) => `reconciled ${n} stuck run(s) to interrupted`)

  // Project runs drive the same scheduler, one workflow run at a time. Every
  // change to a project run's record goes to the renderer whole.
  const projectRuns = new ProjectRunRepository(database.kvStore)
  const projectRunner = new ProjectRunner({
    projectRuns,
    collections,
    workflows,
    environments,
    runs,
    scheduler,
    onChange: (projectRun) => publishToClients(PROJECT_RUN_CHANGED_CHANNEL, projectRun),
  })
  const interruptedProjectRuns = projectRunner.reconcileOnStartup()
  reportCount(bootstrapLog, interruptedProjectRuns, (n) => `reconciled ${n} stuck project run(s) to interrupted`)

  // Services over the scoped repos; RunService drives the scheduler so
  // runs.create actually executes and runs.cancel aborts a live run. The
  // run-event broker gives runs.create/wait their event-driven observation
  // without DB polling; a disconnect or deadline never cancels the run.
  const workflowService = new WorkflowService(workflows, scopeResolver, collections, environments, { defaultLayout })
  pendingLayouts = workflowService.pendingLayouts
  // Every run is checked for `{{env.*}}` that are not set and `{{secrets.*}}`
  // that are not set or are empty before it starts: workflow runs, project runs and
  // browser inspections. The renderer checks before its own runs and shows
  // the result itself; an agent's refused run is pushed to the window,
  // because only the user can add the secrets it lacks.
  const runInputs = new RunInputChecker({
    workflows,
    environments,
    // Opened here only to see whether the value is blank; it never leaves main.
    secretState: async (name, chain) => secretStateOf(await secretService.resolvePlaintext(name, chain)),
  })
  const runInputGate: RunInputGate = {
    check: (workspaceId, workflowId, selectedEnvironmentId) => runInputs.check(workspaceId, workflowId, selectedEnvironmentId),
    refused: (refusal, agent) => {
      if (agent !== undefined) agentHost?.runRefused(refusal, agent)
    },
  }
  const runService = new RunService(runs, scopeResolver, scheduler, runEvents, runInputGate)
  const onboarding = new OnboardingService(appSettings)
  onboarding.start({ installedVersion: version, isNewProfile })
  const projectRunService = new ProjectRunService(projectRunner, projectRuns, collections, scopeResolver, runInputGate)
  const deps: HandlerDeps = {
    onboarding,
    app: appHandlers,
    agentTools: agentHost !== undefined,
    ...(agentHost === undefined
      ? {}
      : {
          branches: {
            // Started by the host, once its interface is up.
            git: () => gitSync,
            withWindowEdits: agentHost.withWindowEdits,
            onAgentBranch: (change) => {
              publishToClients(GIT_AGENT_BRANCH_CHANNEL, change)
              // A switch announces its import itself; a new branch imports nothing, but lists by branch changed.
              if (change.created || change.merged) {
                for (const domain of IMPORTED_DOMAINS) publishDataRefresh({ domain, action: "gitImport", workspaceId: change.workspaceId })
              }
            },
          },
        }),
    workspaces: new WorkspaceService(workspaces, workflows, scopeResolver),
    collections: new CollectionService(collections, workflows, scopeResolver),
    workflows: workflowService,
    workflowAnalysis: new WorkflowAnalysisService(workflowService, runService),
    assertionAuthoring: new AssertionAuthoringService(workflowService, runService),
    canvasSettings,
    environments: new EnvironmentService(environments, scopeResolver, workflows, secretStore),
    nodePresets: new NodePresetService(nodePresets, scopeResolver),
    runs: runService,
    snapshots,
    runArtifacts,
    secrets: secretService,
    projects: new ProjectExportService(
      collections,
      workflows,
      environments,
      scopeResolver,
      secretStore,
      () => clock.isoNow(),
    ),
    imports: new ImportService(workflows, environments, collections, scopeResolver, http, { defaultLayout }),
    grpcDiscovery: new GrpcDiscoveryService(http),
    projectRuns: projectRunService,
    runFilm: new RunFilmService({ runs: runService, workflows, environments, projectRuns: projectRunService, collections }),
    runOverview: new RunOverviewService({ runs, workflows, collections, projectRuns, environments, scopeResolver }),
  }
  registerAllHandlers(ipcRouter, deps)

  // OAuth 2.0 sign-in. Off the router like updates:* and agents:*: it
  // opens the system browser and writes the secret store, and the router is
  // the MCP bridge's handler list. A run never signs in — an agent-started
  // one that needs a token nobody has fetched fails with that message.
  const oauthService = new OAuthService({
    http,
    secrets: secretService,
    environments,
    openExternal,
    ...(stop === undefined ? {} : { signal: stop }),
  })
  calls.handleFrom(
    OAUTH_CHANNELS.authorize,
    async (client, request: OAuthTokenRequest) => {
      const status = await oauthService.authorize(request)
      focusClient(client)
      return status
    },
  )
  calls.handle(OAUTH_CHANNELS.status, (request: OAuthTokenRequest) => oauthService.status(request))
  calls.handle(OAUTH_CHANNELS.clear, (request: OAuthTokenRequest) => oauthService.clear(request))

  // Settings > Network. Off the router like oauth:*: where every request
  // goes and which servers are trusted is the user's call, never an agent's.
  // The desktop's file picker fills in certificate paths.
  calls.handle(NETWORK_CHANNELS.get, () => networkSettings.state())
  calls.handle(
    NETWORK_CHANNELS.save,
    (update: unknown) => {
      applyNetwork(networkSettings.save(update))
      return networkSettings.state()
    },
  )

  // Settings > Browser. Off the router like network:*: which browser runs and
  // whether a window appears on the user's screen is the user's call, never an
  // agent's. `listInstalled` launches and closes each candidate to find out;
  // results are cached for a minute and `force` re-checks.
  calls.handle(BROWSER_CHANNELS.getSettings, () => browserSettings.get())
  calls.handle(BROWSER_CHANNELS.setSettings, (settings: unknown) => browserSettings.save(settings))
  calls.handle(
    BROWSER_CHANNELS.listInstalled,
    (force: unknown) => {
      const firefoxPath = installedFirefox(browsersDir)
      return detectInstalledBrowsers({ force: force === true, ...(firefoxPath === undefined ? {} : { firefoxPath }) })
    },
  )

  // Recording. Off the router for a sharper reason still: it opens a window
  // on the user's screen and sees every key typed into it. The steps go to
  // the canvas, which inserts them; nothing here writes a workflow.
  const recordingHolder = new RecordingHolder(() => recordingService)
  const recordingService: BrowserRecordingService = new BrowserRecordingService({
    workflows,
    environments,
    secrets: {
      list: (workspaceId, scopeType, scopeId) => secretService.list(workspaceId, scopeType, scopeId),
      resolvePlaintext: (name, chain) => secretService.resolvePlaintext(name, chain),
    },
    launch: browserLaunch,
    machine,
    publish: (event) => recordingHolder.publish(event),
    now: () => Date.now(),
    // Re-pick and re-record replay the workflow as an ordinary run, in a
    // browser on the user's screen that the run leaves open.
    replay: (request, signal) => {
      const runs = scheduler
      if (runs === null) return Promise.reject(new Error("the run scheduler is not ready"))
      return replayToNode(runs, { ...browserLaunch(), headless: false }, request, signal)
    },
    outbox: new RecordingOutboxRepository(database.kvStore),
  })
  calls.handleFrom(BROWSER_CHANNELS.startRecording, (client, request: unknown) => recordingHolder.start(client, () => recordingService.start(request)))
  calls.handle(BROWSER_CHANNELS.stopRecording, () => recordingService.stop())
  calls.handleFrom(BROWSER_CHANNELS.recordingStatus, (client) => recordingHolder.status(client))
  calls.handleFrom(BROWSER_CHANNELS.ackRecording, (client, input: unknown) => recordingHolder.ack(client, input))
  calls.handleFrom(BROWSER_CHANNELS.discardRecording, (client, input: unknown) => recordingHolder.discard(client, input))
  calls.handleFrom(BROWSER_CHANNELS.repickElement, (client, request: unknown) => recordingHolder.start(client, () => recordingService.repick(request)))
  calls.handleFrom(BROWSER_CHANNELS.rerecordFrom, (client, request: unknown) => recordingHolder.start(client, () => recordingService.rerecord(request)))
  calls.handleFrom(BROWSER_CHANNELS.recordAfter, (client, request: unknown) => recordingHolder.start(client, () => recordingService.recordAfter(request)))

  registerStorageHandlers(calls, storageService)

  // A project's schedule. The host calls `start` once its interface is up, and `dispose` before it drains the runs.
  const schedules = new ProjectScheduleService({
    schedules: new ProjectScheduleRepository(database.kvStore),
    projectRuns,
    projectRunService,
    runner: projectRunner,
    collections,
    scopeResolver,
    sources: { workflows, environments, resolveSecret },
    ...(options.scheduledRunFailed === undefined ? {} : { onFailed: options.scheduledRunFailed }),
  })
  registerScheduleHandlers(calls, schedules)

  // Version history. Each host registers its calls: the desktop all of them
  // (registerGitHandlers), one without git accounts those of history alone.
  const sync = createGitSync(
    userData,
    gitWorkerFile,
    {
      workspaces,
      collections,
      workflows,
      environments,
      presets: nodePresets,
      workspaceGit,
    },
    hostCli,
    (status) => publishToClients(GIT_STATUS_CHANGED_CHANNEL, status),
    publishDataRefresh,
    (workspaceId) => {
      const recording = recordingService.status()
      if (recording?.active === true && recording.status.workspaceId === workspaceId) {
        return "A browser recording is in progress. Stop it first."
      }
      const running = [...runs.listNonTerminal(), ...projectRuns.listNonTerminal()].some((run) => run.workspaceId === workspaceId)
      if (running) return "A run is in progress in this workspace. Wait for it to finish, or cancel it, first."
      return agentGuard.busyWith(workspaceId)
    },
    (workspaceId) => pendingLayouts?.flush((workflowId) => workflows.getById(workflowId)?.workspaceId === workspaceId),
    secretStore,
    stop,
    options.gitStart,
  )
  gitSync = sync

  return {
    workspaces, collections, workflows, workspaceGit, agents, agentGuard, agentRunApprovals, scopeResolver, clock, runEvents, scheduler, pendingLayouts, browsersDir, browserLaunch,
    networkConfig: (): NetworkConfig => networkConfig, schedules, storageService, recordingService, gitSync: sync, secrets: secretService, http,
  }
}
