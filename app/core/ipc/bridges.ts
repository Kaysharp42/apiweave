// fallow-ignore-file code-duplication -- one registration table per bridge: every property names a channel and forwards to `call`, so any method gained clones every other by construction; fallow 2.104 has no range form
import type { AgentsBridge } from "@shared/types/AgentsBridge"
import type { BackgroundSettings } from "@shared/types/BackgroundSettings"
import type { BrowserBridge } from "@shared/types/BrowserBridge"
import type { EditsSettleRequest } from "@shared/types/EditsSettleRequest"
import type { GitBridge } from "@shared/types/GitBridge"
import type { McpBridge } from "@shared/types/McpBridge"
import type { NetworkBridge } from "@shared/types/NetworkBridge"
import type { OAuthBridge } from "@shared/types/OAuthBridge"
import type { ProjectRun } from "@shared/types/ProjectRun"
import type { AgentWriteEvent } from "@shared/types/AgentWriteEvent"
import type { RunFinishedEvent } from "@shared/types/RunFinishedEvent"
import type { RunInputsMissingEvent } from "@shared/types/RunInputsMissingEvent"
import type { RunProgressEvent } from "@shared/types/RunProgressEvent"
import type { RunStartedEvent } from "@shared/types/RunStartedEvent"
import type { ScheduleBridge } from "@shared/types/ScheduleBridge"
import type { StorageBridge } from "@shared/types/StorageBridge"
import type { UpdatesBridge } from "@shared/types/UpdateStatus"
import type { WebInterfaceBridge } from "@shared/types/WebInterfaceBridge"
import type { WorkflowChangedEvent } from "@shared/types/WorkflowChangedEvent"
import {
  AGENT_CHANNELS,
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
  NETWORK_CHANNELS,
  OAUTH_CHANNELS,
  PROJECT_RUN_CHANGED_CHANNEL,
  RUN_FINISHED_CHANNEL,
  RUN_INPUTS_MISSING_CHANNEL,
  RUN_STARTED_CHANNEL,
  runProgressChannel,
  SCHEDULE_CHANNELS,
  SCHEDULE_OPEN_CHANNEL,
  STORAGE_CHANNELS,
  UPDATE_STATUS_CHANGED_CHANNEL,
  WEB_INTERFACE_CHANNELS,
  WORKFLOW_CHANGED_CHANNEL,
} from "./channels"

/** How an interface reaches main: `ipcRenderer` in the window, the event socket in a browser tab. */
export interface BridgeTransport {
  readonly call: <T>(channel: string, ...args: readonly unknown[]) => Promise<T>
  readonly subscribe: <T>(channel: string, callback: (value: T) => void) => () => void
}

/** Tray and start-at-login: the part of the desktop bridge that is not about the window itself. */
interface BackgroundBridge {
  readonly getBackground: () => Promise<BackgroundSettings>
  readonly setBackground: (settings: BackgroundSettings) => Promise<BackgroundSettings>
}

/** What main tells every interface about runs, workflows and agents' writes. */
interface EventsBridge {
  readonly onRunProgress: (runId: string, callback: (event: RunProgressEvent) => void) => () => void
  readonly onRunStarted: (callback: (event: RunStartedEvent) => void) => () => void
  readonly onRunFinished: (callback: (event: RunFinishedEvent) => void) => () => void
  readonly onRunInputsMissing: (callback: (event: RunInputsMissingEvent) => void) => () => void
  readonly onProjectRunChanged: (callback: (projectRun: ProjectRun) => void) => () => void
  readonly onAgentWrite: (callback: (event: AgentWriteEvent) => void) => () => void
  readonly onWorkflowChanged: (callback: (event: WorkflowChangedEvent) => void) => () => void
}

export interface Bridges {
  readonly events: EventsBridge
  readonly background: BackgroundBridge
  readonly mcp: McpBridge
  readonly updates: UpdatesBridge
  /** Without `attach`: a terminal's output reaches the window and a browser tab differently. */
  readonly agents: Omit<AgentsBridge, "attach">
  readonly oauth: OAuthBridge
  readonly network: NetworkBridge
  readonly storage: StorageBridge
  readonly web: WebInterfaceBridge
  readonly browser: BrowserBridge
  readonly schedule: ScheduleBridge
  readonly git: GitBridge
}

/**
 * The bridges, defined once for preload and for the browser's stand-in, so a
 * method added for the window is there in a browser too.
 */
export function createBridges({ call, subscribe }: BridgeTransport): Bridges {
  /** A method: its channel, with the parameters and result of the property it is assigned to. */
  const forward =
    <Args extends readonly unknown[], Result>(channel: string) =>
    (...args: Args): Promise<Result> =>
      call<Result>(channel, ...args)
  /** An event: its channel, with the payload of the property it is assigned to. */
  const on =
    <T>(channel: string) =>
    (callback: (value: T) => void): (() => void) =>
      subscribe(channel, callback)

  const events: EventsBridge = {
    onRunProgress: (runId, callback) => subscribe(runProgressChannel(runId), callback),
    onRunStarted: on(RUN_STARTED_CHANNEL),
    onRunFinished: on(RUN_FINISHED_CHANNEL),
    onRunInputsMissing: on(RUN_INPUTS_MISSING_CHANNEL),
    onProjectRunChanged: on(PROJECT_RUN_CHANGED_CHANNEL),
    onAgentWrite: on(AGENT_WRITE_CHANNEL),
    onWorkflowChanged: on(WORKFLOW_CHANGED_CHANNEL),
  }
  const background: BackgroundBridge = {
    getBackground: forward("background:get"),
    setBackground: forward("background:set"),
  }
  const mcp: McpBridge = {
    getStatus: forward("mcp:getStatus"),
    enable: forward("mcp:enable"),
    disable: forward("mcp:disable"),
    regenerateToken: forward("mcp:regenerateToken"),
    listAgentApprovals: forward("mcp:listAgentApprovals"),
    revokeAgentApproval: forward("mcp:revokeAgentApproval"),
    setAutoApproveAgentRuns: forward("mcp:setAutoApproveAgentRuns"),
    listAgentConnections: forward("mcp:listAgentConnections"),
    connectAgent: forward("mcp:connectAgent"),
    disconnectAgent: forward("mcp:disconnectAgent"),
  }
  const updates: UpdatesBridge = {
    getStatus: forward("updates:getStatus"),
    check: forward("updates:check"),
    download: forward("updates:download"),
    setPolicy: forward("updates:setPolicy"),
    restartAndInstall: forward("updates:restartAndInstall"),
    openReleasePage: forward("updates:openReleasePage"),
    openLogFile: forward("updates:openLogFile"),
    onStatusChanged: on(UPDATE_STATUS_CHANGED_CHANNEL),
  }
  const agents: Bridges["agents"] = {
    listRoster: forward(AGENT_CHANNELS.listRoster),
    refreshAvailability: forward(AGENT_CHANNELS.refreshAvailability),
    saveCustomAgent: forward(AGENT_CHANNELS.saveCustomAgent),
    deleteCustomAgent: forward(AGENT_CHANNELS.deleteCustomAgent),
    getDefaultAgentKey: forward(AGENT_CHANNELS.getDefaultAgentKey),
    setDefaultAgentKey: forward(AGENT_CHANNELS.setDefaultAgentKey),
    resolveLocalPath: forward(AGENT_CHANNELS.resolveLocalPath),
    chooseLocalPath: forward(AGENT_CHANNELS.chooseLocalPath),
    clearLocalPath: forward(AGENT_CHANNELS.clearLocalPath),
    listSessions: forward(AGENT_CHANNELS.listSessions),
    launchExternal: forward(AGENT_CHANNELS.launchExternal),
    launchEmbedded: forward(AGENT_CHANNELS.launchEmbedded),
    resumeSession: forward(AGENT_CHANNELS.resumeSession),
    write: forward(AGENT_CHANNELS.write),
    resize: forward(AGENT_CHANNELS.resize),
    setPaused: forward(AGENT_CHANNELS.setPaused),
    killSession: forward(AGENT_CHANNELS.killSession),
    deleteSession: forward(AGENT_CHANNELS.deleteSession),
    onSessionChanged: on(AGENT_SESSION_CHANGED_CHANNEL),
  }
  const oauth: OAuthBridge = {
    authorize: forward(OAUTH_CHANNELS.authorize),
    status: forward(OAUTH_CHANNELS.status),
    clear: forward(OAUTH_CHANNELS.clear),
  }
  const network: NetworkBridge = {
    get: forward(NETWORK_CHANNELS.get),
    save: forward(NETWORK_CHANNELS.save),
    chooseFile: forward(NETWORK_CHANNELS.chooseFile),
  }
  const storage: StorageBridge = {
    getSettings: forward(STORAGE_CHANNELS.getSettings),
    saveSettings: forward(STORAGE_CHANNELS.saveSettings),
    usage: forward(STORAGE_CHANNELS.usage),
    preview: forward(STORAGE_CHANNELS.preview),
    purge: forward(STORAGE_CHANNELS.purge),
    compact: forward(STORAGE_CHANNELS.compact),
  }
  const web: WebInterfaceBridge = {
    getStatus: forward(WEB_INTERFACE_CHANNELS.getStatus),
    setEnabled: forward(WEB_INTERFACE_CHANNELS.setEnabled),
    openInBrowser: forward(WEB_INTERFACE_CHANNELS.openInBrowser),
    copySignInLink: forward(WEB_INTERFACE_CHANNELS.copySignInLink),
    setSignInRequired: forward(WEB_INTERFACE_CHANNELS.setSignInRequired),
    noteUnsaved: forward(WEB_INTERFACE_CHANNELS.noteUnsaved),
  }
  const browser: BrowserBridge = {
    getSettings: forward(BROWSER_CHANNELS.getSettings),
    setSettings: forward(BROWSER_CHANNELS.setSettings),
    listInstalled: forward(BROWSER_CHANNELS.listInstalled),
    installFirefox: forward(BROWSER_CHANNELS.installFirefox),
    cancelFirefoxInstall: forward(BROWSER_CHANNELS.cancelFirefoxInstall),
    firefoxInstallStatus: forward(BROWSER_CHANNELS.firefoxInstallStatus),
    startRecording: forward(BROWSER_CHANNELS.startRecording),
    stopRecording: forward(BROWSER_CHANNELS.stopRecording),
    recordingStatus: forward(BROWSER_CHANNELS.recordingStatus),
    ackRecording: forward(BROWSER_CHANNELS.ackRecording),
    discardRecording: forward(BROWSER_CHANNELS.discardRecording),
    repickElement: forward(BROWSER_CHANNELS.repickElement),
    rerecordFrom: forward(BROWSER_CHANNELS.rerecordFrom),
    recordAfter: forward(BROWSER_CHANNELS.recordAfter),
    onRecording: on(BROWSER_RECORDING_CHANNEL),
    onFirefoxInstallStatus: on(BROWSER_INSTALL_STATUS_CHANNEL),
  }
  const schedule: ScheduleBridge = {
    get: forward(SCHEDULE_CHANNELS.get),
    preview: forward(SCHEDULE_CHANNELS.preview),
    save: forward(SCHEDULE_CHANNELS.save),
    remove: forward(SCHEDULE_CHANNELS.remove),
    onOpen: on(SCHEDULE_OPEN_CHANNEL),
  }
  const git: GitBridge = {
    status: forward(GIT_CHANNELS.status),
    statusAll: forward(GIT_CHANNELS.statusAll),
    track: forward(GIT_CHANNELS.track),
    untrackLoss: forward(GIT_CHANNELS.untrackLoss),
    untrack: forward(GIT_CHANNELS.untrack),
    setMode: forward(GIT_CHANNELS.setMode),
    syncNow: forward(GIT_CHANNELS.syncNow),
    pendingChanges: forward(GIT_CHANNELS.pendingChanges),
    mergeState: forward(GIT_CHANNELS.mergeState),
    saveMergePicks: forward(GIT_CHANNELS.saveMergePicks),
    mergeRecordCommits: forward(GIT_CHANNELS.mergeRecordCommits),
    resolveMerge: forward(GIT_CHANNELS.resolveMerge),
    abandonMerge: forward(GIT_CHANNELS.abandonMerge),
    connectRemote: forward(GIT_CHANNELS.connectRemote),
    disconnectRemote: forward(GIT_CHANNELS.disconnectRemote),
    discardLocalChanges: forward(GIT_CHANNELS.discardLocalChanges),
    openFromGit: forward(GIT_CHANNELS.openFromGit),
    listRemoteBranches: forward(GIT_CHANNELS.listRemoteBranches),
    listBranches: forward(GIT_CHANNELS.listBranches),
    switchBranch: forward(GIT_CHANNELS.switchBranch),
    createBranch: forward(GIT_CHANNELS.createBranch),
    branchReview: forward(GIT_CHANNELS.branchReview),
    updateFromBase: forward(GIT_CHANNELS.updateFromBase),
    mergeIntoBase: forward(GIT_CHANNELS.mergeIntoBase),
    deleteBranch: forward(GIT_CHANNELS.deleteBranch),
    pullRequestPage: forward(GIT_CHANNELS.pullRequestPage),
    listAccounts: forward(GIT_CHANNELS.listAccounts),
    setAccount: forward(GIT_CHANNELS.setAccount),
    signIn: forward(GIT_CHANNELS.signIn),
    cancelSignIn: forward(GIT_CHANNELS.cancelSignIn),
    openSignInPage: forward(GIT_CHANNELS.openSignInPage),
    listOwners: forward(GIT_CHANNELS.listOwners),
    createRepository: forward(GIT_CHANNELS.createRepository),
    listRepositories: forward(GIT_CHANNELS.listRepositories),
    listTaggedWorkspaces: forward(GIT_CHANNELS.listTaggedWorkspaces),
    codeFolder: forward(GIT_CHANNELS.codeFolder),
    chooseCodeFolder: forward(GIT_CHANNELS.chooseCodeFolder),
    clearCodeFolder: forward(GIT_CHANNELS.clearCodeFolder),
    codePullRequest: forward(GIT_CHANNELS.codePullRequest),
    agentAtWork: forward(GIT_CHANNELS.agentAtWork),
    onSignInPrompt: on(GIT_SIGN_IN_PROMPT_CHANNEL),
    onStatusChanged: on(GIT_STATUS_CHANGED_CHANNEL),
    onAgentBranch: on(GIT_AGENT_BRANCH_CHANNEL),
    onEditsSettleRequested: (handler) =>
      subscribe<EditsSettleRequest>(GIT_EDITS_SETTLE_REQUEST_CHANNEL, ({ requestId, workspaceId }) => {
        const reply = (saved: boolean): Promise<void> => call(GIT_EDITS_SETTLE_REPLY_CHANNEL, requestId, saved)
        // A save that throws left something unsaved. An answer that cannot be sent is one main no longer waits for.
        handler(workspaceId)
          .then(reply, () => reply(false))
          .catch(() => undefined)
      }),
    onEditsSettleEnded: on(GIT_EDITS_SETTLE_ENDED_CHANNEL),
  }
  return { events, background, mcp, updates, agents, oauth, network, storage, web, browser, schedule, git }
}
