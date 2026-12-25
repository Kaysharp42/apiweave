// fallow-ignore-file code-duplication -- the bridge objects at the bottom are the typed surface of the registry they front: every property names a channel and forwards to `invoke`, so any method gained clones every other by construction (same reasoning as `src/utils/apiweaveClient.ts`, and the same file-level form); fallow 2.104 has no range form
import { contextBridge, ipcRenderer } from "electron"
import type { ContractResult } from "@shared/contract/errors"
import type { RunProgressEvent } from "@shared/types/RunProgressEvent"
import type { McpStatus } from "@shared/types/McpStatus"
import type { AgentMcpConnections } from "@shared/types"
import type { AgentRunApproval } from "@shared/types/AgentRunApproval"
import type { AgentsBridge } from "@shared/types/AgentsBridge"
import type { AgentSessionEvent } from "@shared/types/AgentSessionEvent"
import type { WorkflowChangedEvent } from "@shared/types/WorkflowChangedEvent"
import type { RunFinishedEvent } from "@shared/types/RunFinishedEvent"
import type { RunStartedEvent } from "@shared/types/RunStartedEvent"
import type { RunInputsMissingEvent } from "@shared/types/RunInputsMissingEvent"
import type { ProjectRun } from "@shared/types/ProjectRun"
import type { AgentWriteEvent } from "@shared/types/AgentWriteEvent"
import { AGENT_OUTPUT_PORT_MESSAGE_KEY } from "@shared/types/AgentOutputEvent"
import type { UpdatesBridge, UpdateStatus } from "@shared/types/UpdateStatus"
import type { OAuthBridge } from "@shared/types/OAuthBridge"
import type { NetworkBridge } from "@shared/types/NetworkBridge"
import type { StorageBridge } from "@shared/types/StorageBridge"
import type { WebInterfaceBridge } from "@shared/types/WebInterfaceBridge"
import type { WebInterfaceStatus } from "@shared/types/WebInterfaceStatus"
import type { BrowserBridge } from "@shared/types/BrowserBridge"
import type { BrowserRecordingEvent } from "@shared/types/BrowserRecordingEvent"
import type { FirefoxInstallStatus } from "@shared/types/FirefoxInstallStatus"
import type { AgentBranchChange } from "@shared/types/AgentBranchChange"
import type { GitBridge } from "@shared/types/GitBridge"
import type { BackgroundSettings } from "@shared/types/BackgroundSettings"
import type { WindowChromeRequest } from "@shared/types/WindowChromeState"
import type { GitSignInPrompt } from "@shared/types/GitSignInPrompt"
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus"
import {
  AGENT_CHANNELS,
  AGENT_OUTPUT_PORT_CHANNEL,
  AGENT_SESSION_CHANGED_CHANNEL,
  AGENT_WRITE_CHANNEL,
  BROWSER_CHANNELS,
  BROWSER_INSTALL_STATUS_CHANNEL,
  BROWSER_RECORDING_CHANNEL,
  GIT_AGENT_BRANCH_CHANNEL,
  GIT_CHANNELS,
  GIT_EDITS_SETTLE_ENDED_CHANNEL,
  GIT_EDITS_SETTLE_REPLY_CHANNEL,
  GIT_EDITS_SETTLE_REQUEST_CHANNEL,
  GIT_SIGN_IN_PROMPT_CHANNEL,
  GIT_STATUS_CHANGED_CHANNEL,
  INVOKE_CHANNEL,
  NETWORK_CHANNELS,
  OAUTH_CHANNELS,
  PROJECT_RUN_CHANGED_CHANNEL,
  runProgressChannel,
  RUN_INPUTS_MISSING_CHANNEL,
  RUN_FINISHED_CHANNEL,
  RUN_STARTED_CHANNEL,
  SCREEN_READER_ARG,
  STORAGE_CHANNELS,
  UPDATE_STATUS_CHANGED_CHANNEL,
  WEB_INTERFACE_CHANNELS,
  WINDOW_CLOSE_ACK_CHANNEL,
  WINDOW_CLOSE_REPLY_CHANNEL,
  WINDOW_CLOSE_REQUEST_CHANNEL,
  WORKFLOW_CHANGED_CHANNEL,
} from "../core/ipc/channels"

/**
 * Registers an ipcRenderer listener and returns its unsubscribe. Every event
 * bridge below needs the same three steps — wrap the handler, register it,
 * hand back a remover that closes over *that* handler — and a remover built
 * against a different function silently leaks a listener per renderer reload.
 * One implementation means that can only be right or wrong once.
 */
function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, value: T): void => callback(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

/**
 * A no-argument `ipcRenderer.invoke` for one channel, typed. Every request-style
 * bridge method below is this same line, and writing it out per method means the
 * channel name and the return type are asserted in n places instead of one.
 */
function call<T>(channel: string): () => Promise<T> {
  return () => ipcRenderer.invoke(channel) as Promise<T>
}

/**
 * The argument-taking counterpart of {@link call}: a bridge-method factory that
 * forwards one channel through `ipcRenderer.invoke`, with the method's own
 * parameter and return types supplied by the bridge interface it is assigned
 * into. Every request-style method of the agents bridge is this same line, and
 * writing it out per method means the channel name and the types are asserted
 * in n places instead of one.
 */
function invokeBridge<Args extends readonly unknown[], Result>(channel: string): (...args: Args) => Promise<Result> {
  return (...args: Args) => ipcRenderer.invoke(channel, ...args) as Promise<Result>
}

/**
 * The untyped data-channel primitive. The renderer (Task 17) wraps `invoke` with
 * `createApiweaveClient` to get `window.apiweave.domain.action(payload)` sugar —
 * the proxy is built renderer-side because `contextBridge` cannot clone Proxies.
 */
type IpcBridge = {
  readonly invoke: (domain: string, action: string, payload: unknown) => Promise<ContractResult<unknown>>
  readonly onRunProgress: (runId: string, callback: (event: RunProgressEvent) => void) => () => void
  readonly onRunStarted: (callback: (event: RunStartedEvent) => void) => () => void
  readonly onRunFinished: (callback: (event: RunFinishedEvent) => void) => () => void
  readonly onRunInputsMissing: (callback: (event: RunInputsMissingEvent) => void) => () => void
  readonly onProjectRunChanged: (callback: (projectRun: ProjectRun) => void) => () => void
  readonly onAgentWrite: (callback: (event: AgentWriteEvent) => void) => () => void
  readonly onWorkflowChanged: (callback: (event: WorkflowChangedEvent) => void) => () => void
}

const ipcBridge: IpcBridge = {
  invoke: (domain, action, payload) =>
    ipcRenderer.invoke(INVOKE_CHANNEL, { domain, action, payload }) as Promise<ContractResult<unknown>>,
  onRunProgress: (runId, callback) =>
    subscribe<RunProgressEvent>(runProgressChannel(runId), callback),
  onRunStarted: (callback) => subscribe<RunStartedEvent>(RUN_STARTED_CHANNEL, callback),
  onRunFinished: (callback) => subscribe<RunFinishedEvent>(RUN_FINISHED_CHANNEL, callback),
  onRunInputsMissing: (callback) => subscribe<RunInputsMissingEvent>(RUN_INPUTS_MISSING_CHANNEL, callback),
  onProjectRunChanged: (callback) => subscribe<ProjectRun>(PROJECT_RUN_CHANGED_CHANNEL, callback),
  onAgentWrite: (callback) => subscribe<AgentWriteEvent>(AGENT_WRITE_CHANNEL, callback),
  onWorkflowChanged: (callback) =>
    subscribe<WorkflowChangedEvent>(WORKFLOW_CHANGED_CHANNEL, callback),
}

contextBridge.exposeInMainWorld("__APIWEAVE_IPC__", ipcBridge)

type DesktopBridge = {
  /** `process.platform` — the renderer uses it to sit clear of macOS traffic lights. */
  readonly platform: string
  /**
   * Repaint the window background and native title-bar controls: theme, and
   * dimmed under a dialog. The preference rides along for the next launch.
   */
  readonly applyChrome: (request: WindowChromeRequest) => Promise<void>
  /** True when main detected assistive technology — see `screenReaderArgs` there. */
  readonly screenReader: boolean
  /**
   * Main asks before the window closes or the app quits. The handler resolves
   * whether that may go ahead; until it does, main waits.
   */
  readonly onCloseRequested: (handler: () => Promise<boolean>) => () => void
  /** Tray and start-at-login. Privileged like updates:*, so off the router. */
  readonly getBackground: () => Promise<BackgroundSettings>
  readonly setBackground: (settings: BackgroundSettings) => Promise<BackgroundSettings>
}

const desktopBridge: DesktopBridge = {
  platform: process.platform,
  applyChrome: (request) => ipcRenderer.invoke("window:applyChrome", request) as Promise<void>,
  screenReader: process.argv.includes(SCREEN_READER_ARG),
  onCloseRequested: (handler) => {
    const listener = (): void => {
      ipcRenderer.send(WINDOW_CLOSE_ACK_CHANNEL)
      // A handler that throws must not trap the user in an app they cannot quit.
      void handler().then(
        (proceed) => ipcRenderer.send(WINDOW_CLOSE_REPLY_CHANNEL, proceed),
        () => ipcRenderer.send(WINDOW_CLOSE_REPLY_CHANNEL, true),
      )
    }
    ipcRenderer.on(WINDOW_CLOSE_REQUEST_CHANNEL, listener)
    return () => ipcRenderer.removeListener(WINDOW_CLOSE_REQUEST_CHANNEL, listener)
  },
  getBackground: call<BackgroundSettings>("background:get"),
  setBackground: (settings) => ipcRenderer.invoke("background:set", settings) as Promise<BackgroundSettings>,
}

contextBridge.exposeInMainWorld("__APIWEAVE_DESKTOP__", desktopBridge)

/** Opt-in MCP server controls for the Setup-MCP dialog. */
type McpBridge = {
  readonly getStatus: () => Promise<McpStatus>
  readonly enable: () => Promise<McpStatus>
  readonly disable: () => Promise<McpStatus>
  readonly regenerateToken: () => Promise<McpStatus>
  readonly listAgentApprovals: () => Promise<readonly AgentRunApproval[]>
  readonly revokeAgentApproval: (approvalId: string) => Promise<boolean>
  readonly setAutoApproveAgentRuns: (enabled: boolean) => Promise<McpStatus>
  /** Connect your agents: writes other applications' config files, so privileged. */
  readonly listAgentConnections: () => Promise<AgentMcpConnections>
  readonly connectAgent: (clientId: string) => Promise<AgentMcpConnections>
  readonly disconnectAgent: (clientId: string) => Promise<AgentMcpConnections>
}

const mcpBridge: McpBridge = {
  getStatus: call<McpStatus>("mcp:getStatus"),
  enable: call<McpStatus>("mcp:enable"),
  disable: call<McpStatus>("mcp:disable"),
  regenerateToken: call<McpStatus>("mcp:regenerateToken"),
  listAgentApprovals: call<readonly AgentRunApproval[]>("mcp:listAgentApprovals"),
  revokeAgentApproval: (approvalId) =>
    ipcRenderer.invoke("mcp:revokeAgentApproval", approvalId) as Promise<boolean>,
  setAutoApproveAgentRuns: (enabled) =>
    ipcRenderer.invoke("mcp:setAutoApproveAgentRuns", enabled) as Promise<McpStatus>,
  listAgentConnections: call<AgentMcpConnections>("mcp:listAgentConnections"),
  connectAgent: invokeBridge<[string], AgentMcpConnections>("mcp:connectAgent"),
  disconnectAgent: invokeBridge<[string], AgentMcpConnections>("mcp:disconnectAgent"),
}

contextBridge.exposeInMainWorld("__APIWEAVE_MCP__", mcpBridge)

// Update checks for the Settings > Updates panel. The shape lives in
// @shared/types/UpdateStatus because the renderer's client consumes the same
// contract — see UpdatesBridge there.
const updatesBridge: UpdatesBridge = {
  getStatus: call<UpdateStatus>("updates:getStatus"),
  check: call<UpdateStatus>("updates:check"),
  download: call<UpdateStatus>("updates:download"),
  setPolicy: (policy) => ipcRenderer.invoke("updates:setPolicy", policy) as Promise<UpdateStatus>,
  restartAndInstall: call<void>("updates:restartAndInstall"),
  openReleasePage: call<void>("updates:openReleasePage"),
  openLogFile: call<void>("updates:openLogFile"),
  onStatusChanged: (callback) => subscribe<UpdateStatus>(UPDATE_STATUS_CHANGED_CHANNEL, callback),
}

contextBridge.exposeInMainWorld("__APIWEAVE_UPDATES__", updatesBridge)

/**
 * Coding-agent roster, project paths and launching.
 *
 * A fourth privileged world rather than a domain on `__APIWEAVE_IPC__`, because
 * that channel routes through `IpcRouter` — which the MCP bridge also serves as
 * a loopback-HTTP transport. Registering process spawning there would put it one
 * whitelist entry away from being callable by a local agent. Same reasoning, and
 * the same shape, as the `mcp:*` and `updates:*` handlers above.
 */
const agentsBridge: AgentsBridge = {
  listRoster: invokeBridge(AGENT_CHANNELS.listRoster),
  refreshAvailability: invokeBridge(AGENT_CHANNELS.refreshAvailability),
  saveCustomAgent: invokeBridge(AGENT_CHANNELS.saveCustomAgent),
  deleteCustomAgent: invokeBridge(AGENT_CHANNELS.deleteCustomAgent),
  getDefaultAgentKey: invokeBridge(AGENT_CHANNELS.getDefaultAgentKey),
  setDefaultAgentKey: invokeBridge(AGENT_CHANNELS.setDefaultAgentKey),
  resolveLocalPath: invokeBridge(AGENT_CHANNELS.resolveLocalPath),
  chooseLocalPath: invokeBridge(AGENT_CHANNELS.chooseLocalPath),
  clearLocalPath: invokeBridge(AGENT_CHANNELS.clearLocalPath),
  listSessions: invokeBridge(AGENT_CHANNELS.listSessions),
  launchExternal: invokeBridge(AGENT_CHANNELS.launchExternal),
  launchEmbedded: invokeBridge(AGENT_CHANNELS.launchEmbedded),
  resumeSession: invokeBridge(AGENT_CHANNELS.resumeSession),
  write: invokeBridge(AGENT_CHANNELS.write),
  resize: invokeBridge(AGENT_CHANNELS.resize),
  setPaused: invokeBridge(AGENT_CHANNELS.setPaused),
  killSession: invokeBridge(AGENT_CHANNELS.killSession),
  deleteSession: invokeBridge(AGENT_CHANNELS.deleteSession),
  attach: invokeBridge(AGENT_CHANNELS.attach),
  onSessionChanged: (callback) => subscribe<AgentSessionEvent>(AGENT_SESSION_CHANGED_CHANNEL, callback),
}

contextBridge.exposeInMainWorld("__APIWEAVE_AGENTS__", agentsBridge)

/** OAuth 2.0 sign-in for HTTP nodes — a privileged world for the same reason as the agents bridge. */
const oauthBridge: OAuthBridge = {
  authorize: invokeBridge(OAUTH_CHANNELS.authorize),
  status: invokeBridge(OAUTH_CHANNELS.status),
  clear: invokeBridge(OAUTH_CHANNELS.clear),
}

contextBridge.exposeInMainWorld("__APIWEAVE_OAUTH__", oauthBridge)

/** Settings > Network — a privileged world for the same reason as the OAuth bridge. */
const networkBridge: NetworkBridge = {
  get: invokeBridge(NETWORK_CHANNELS.get),
  save: invokeBridge(NETWORK_CHANNELS.save),
  chooseFile: invokeBridge(NETWORK_CHANNELS.chooseFile),
}

contextBridge.exposeInMainWorld("__APIWEAVE_NETWORK__", networkBridge)

/** Settings > Storage — privileged for the same reason: it deletes history, backups and logs. */
const storageBridge: StorageBridge = {
  getSettings: invokeBridge(STORAGE_CHANNELS.getSettings),
  saveSettings: invokeBridge(STORAGE_CHANNELS.saveSettings),
  usage: invokeBridge(STORAGE_CHANNELS.usage),
  preview: invokeBridge(STORAGE_CHANNELS.preview),
  purge: invokeBridge(STORAGE_CHANNELS.purge),
  compact: invokeBridge(STORAGE_CHANNELS.compact),
}

contextBridge.exposeInMainWorld("__APIWEAVE_STORAGE__", storageBridge)

/** Settings › Web interface. */
const webInterfaceBridge: WebInterfaceBridge = {
  getStatus: call<WebInterfaceStatus>(WEB_INTERFACE_CHANNELS.getStatus),
  setEnabled: invokeBridge<[boolean], WebInterfaceStatus>(WEB_INTERFACE_CHANNELS.setEnabled),
  openInBrowser: call<void>(WEB_INTERFACE_CHANNELS.openInBrowser),
}

contextBridge.exposeInMainWorld("__APIWEAVE_WEB__", webInterfaceBridge)

/** Settings > Browser and recording — privileged for the same reason, and because it opens windows and sees typing. */
const browserBridge: BrowserBridge = {
  getSettings: invokeBridge(BROWSER_CHANNELS.getSettings),
  setSettings: invokeBridge(BROWSER_CHANNELS.setSettings),
  listInstalled: invokeBridge(BROWSER_CHANNELS.listInstalled),
  installFirefox: invokeBridge(BROWSER_CHANNELS.installFirefox),
  cancelFirefoxInstall: invokeBridge(BROWSER_CHANNELS.cancelFirefoxInstall),
  firefoxInstallStatus: invokeBridge(BROWSER_CHANNELS.firefoxInstallStatus),
  startRecording: invokeBridge(BROWSER_CHANNELS.startRecording),
  stopRecording: invokeBridge(BROWSER_CHANNELS.stopRecording),
  recordingStatus: invokeBridge(BROWSER_CHANNELS.recordingStatus),
  ackRecording: invokeBridge(BROWSER_CHANNELS.ackRecording),
  discardRecording: invokeBridge(BROWSER_CHANNELS.discardRecording),
  repickElement: invokeBridge(BROWSER_CHANNELS.repickElement),
  rerecordFrom: invokeBridge(BROWSER_CHANNELS.rerecordFrom),
  recordAfter: invokeBridge(BROWSER_CHANNELS.recordAfter),
  onRecording: (callback) => subscribe<BrowserRecordingEvent>(BROWSER_RECORDING_CHANNEL, callback),
  onFirefoxInstallStatus: (callback) => subscribe<FirefoxInstallStatus>(BROWSER_INSTALL_STATUS_CHANNEL, callback),
}

contextBridge.exposeInMainWorld("__APIWEAVE_BROWSER__", browserBridge)

/** A workspace's version history: main runs git — a privileged world for the same reason as the network bridge. */
const gitBridge: GitBridge = {
  status: invokeBridge(GIT_CHANNELS.status),
  statusAll: invokeBridge(GIT_CHANNELS.statusAll),
  track: invokeBridge(GIT_CHANNELS.track),
  untrackLoss: invokeBridge(GIT_CHANNELS.untrackLoss),
  untrack: invokeBridge(GIT_CHANNELS.untrack),
  setMode: invokeBridge(GIT_CHANNELS.setMode),
  syncNow: invokeBridge(GIT_CHANNELS.syncNow),
  pendingChanges: invokeBridge(GIT_CHANNELS.pendingChanges),
  mergeState: invokeBridge(GIT_CHANNELS.mergeState),
  saveMergePicks: invokeBridge(GIT_CHANNELS.saveMergePicks),
  mergeRecordCommits: invokeBridge(GIT_CHANNELS.mergeRecordCommits),
  resolveMerge: invokeBridge(GIT_CHANNELS.resolveMerge),
  abandonMerge: invokeBridge(GIT_CHANNELS.abandonMerge),
  connectRemote: invokeBridge(GIT_CHANNELS.connectRemote),
  disconnectRemote: invokeBridge(GIT_CHANNELS.disconnectRemote),
  discardLocalChanges: invokeBridge(GIT_CHANNELS.discardLocalChanges),
  openFromGit: invokeBridge(GIT_CHANNELS.openFromGit),
  listRemoteBranches: invokeBridge(GIT_CHANNELS.listRemoteBranches),
  listBranches: invokeBridge(GIT_CHANNELS.listBranches),
  switchBranch: invokeBridge(GIT_CHANNELS.switchBranch),
  createBranch: invokeBridge(GIT_CHANNELS.createBranch),
  branchReview: invokeBridge(GIT_CHANNELS.branchReview),
  updateFromBase: invokeBridge(GIT_CHANNELS.updateFromBase),
  mergeIntoBase: invokeBridge(GIT_CHANNELS.mergeIntoBase),
  deleteBranch: invokeBridge(GIT_CHANNELS.deleteBranch),
  pullRequestPage: invokeBridge(GIT_CHANNELS.pullRequestPage),
  listAccounts: invokeBridge(GIT_CHANNELS.listAccounts),
  setAccount: invokeBridge(GIT_CHANNELS.setAccount),
  signIn: invokeBridge(GIT_CHANNELS.signIn),
  cancelSignIn: invokeBridge(GIT_CHANNELS.cancelSignIn),
  openSignInPage: invokeBridge(GIT_CHANNELS.openSignInPage),
  listOwners: invokeBridge(GIT_CHANNELS.listOwners),
  createRepository: invokeBridge(GIT_CHANNELS.createRepository),
  listRepositories: invokeBridge(GIT_CHANNELS.listRepositories),
  listTaggedWorkspaces: invokeBridge(GIT_CHANNELS.listTaggedWorkspaces),
  codeFolder: invokeBridge(GIT_CHANNELS.codeFolder),
  chooseCodeFolder: invokeBridge(GIT_CHANNELS.chooseCodeFolder),
  clearCodeFolder: invokeBridge(GIT_CHANNELS.clearCodeFolder),
  codePullRequest: invokeBridge(GIT_CHANNELS.codePullRequest),
  onSignInPrompt: (callback) => subscribe<GitSignInPrompt>(GIT_SIGN_IN_PROMPT_CHANNEL, callback),
  onStatusChanged: (callback) => subscribe<WorkspaceGitStatus>(GIT_STATUS_CHANGED_CHANNEL, callback),
  agentAtWork: invokeBridge(GIT_CHANNELS.agentAtWork),
  onAgentBranch: (callback) => subscribe<AgentBranchChange>(GIT_AGENT_BRANCH_CHANNEL, callback),
  onEditsSettleRequested: (handler) => {
    const listener = (_event: unknown, requestId: number, workspaceId: string): void => {
      const reply = (saved: boolean): void => ipcRenderer.send(GIT_EDITS_SETTLE_REPLY_CHANNEL, requestId, saved)
      // A save that throws left something unsaved.
      void handler(workspaceId).then(reply, () => reply(false))
    }
    ipcRenderer.on(GIT_EDITS_SETTLE_REQUEST_CHANNEL, listener)
    return () => ipcRenderer.removeListener(GIT_EDITS_SETTLE_REQUEST_CHANNEL, listener)
  },
  onEditsSettleEnded: (callback) => subscribe<string>(GIT_EDITS_SETTLE_ENDED_CHANNEL, callback),
}

contextBridge.exposeInMainWorld("__APIWEAVE_GIT__", gitBridge)

/**
 * The one thing that cannot travel over `contextBridge`: a session's output port.
 *
 * `contextBridge` clones what it passes, and a `MessagePort` is transferable but
 * not cloneable — it has to move, not copy. Preload and the page do share one
 * frame, though, so re-posting it with `window.postMessage` and the port in the
 * transfer list carries it across the isolation boundary. This is Electron's own
 * documented pattern for reaching the main world with a port.
 *
 * Registered once at load rather than per subscriber. A port is delivered to
 * exactly one context, so a second listener here would be a second claimant on
 * something that can only be claimed once.
 *
 * It exposes nothing the page did not already have: any script that could listen
 * for this message is running in the page and can call
 * `window.__APIWEAVE_AGENTS__` directly, which is strictly more capability.
 */
ipcRenderer.on(AGENT_OUTPUT_PORT_CHANNEL, (event, payload: { readonly sessionId: string }) => {
  const port = event.ports[0]
  if (port === undefined) return
  window.postMessage({ [AGENT_OUTPUT_PORT_MESSAGE_KEY]: payload.sessionId }, "*", [port])
})
