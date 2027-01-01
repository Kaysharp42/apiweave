import type { HostFeature } from "@shared/constants/webInterface"
import { createBridges } from "../../ipc/bridges"
import {
  AGENT_CHANNELS,
  AGENT_STREAM_CHANNELS,
  BROWSER_CHANNELS,
  GIT_CHANNELS,
  GIT_EDITS_SETTLE_REPLY_CHANNEL,
  NETWORK_CHANNELS,
  WEB_INTERFACE_CHANNELS,
} from "../../ipc/channels"

/**
 * Everything a host without the desktop app answers. A call added here is one
 * every host has, with no coding agent, update or git account behind it.
 */
export const ROUTER: Readonly<Record<string, string>> = {
  app: "info revealDataFolder",
  assertions: "addResponseTimeCheck apply suggest validate",
  browser: "inspect",
  canvasSettings: "get set",
  environments: "create delete deleteVariable duplicate get list moveToWorkspace setDefault setVariable update",
  grpc: "discover",
  nodePresets: "create delete list update",
  onboarding: "clearSavedSetting dismissReleaseNotice finishSetup saveSettingForLater state",
  projects: "addWorkflow cancelRun create delete dryRun export get getRun import importPostman list listRuns listWorkflows moveToWorkspace previewPostman reorder reorderWorkflows run runFilm runReport update",
  runs: "acceptSnapshot cancel checkInputs clearHistory create createIterations createLoad delete film get getArtifact getLatest getLatestFailed getNodeResult getSnapshot history listByWorkflow listByWorkspace loadReport loadResult operations overview report wait workflowDetail",
  secrets: "delete duplicate list moveToScope publicKey resolve set",
  workflows: "attachToCollection create debugContext delete diagnose dryRun duplicate export get getRevision import importCurl importHar importOpenapi importOpenapiUrl importWsdl layout list listItems listRevisions moveToWorkspace nodeSchema patch reorder restoreRevision saveTemplates search searchNodes setEnvironment update",
  workspaces: "create delete get list map update",
}

export const CALLS = [
  "browser:ackRecording", "browser:discardRecording", "browser:getSettings", "browser:listInstalled", "browser:recordAfter",
  "browser:recordingStatus", "browser:repickElement", "browser:rerecordFrom", "browser:setSettings", "browser:startRecording", "browser:stopRecording",
  "git:abandonMerge", "git:branchReview", "git:connectRemote", "git:createBranch", "git:deleteBranch", "git:discardLocalChanges",
  "git:disconnectRemote", "git:listBranches", "git:listRemoteBranches", "git:mergeIntoBase", "git:mergeRecordCommits", "git:mergeState",
  "git:openFromGit", "git:pendingChanges", "git:pullRequestPage", "git:resolveMerge", "git:saveMergePicks", "git:setMode", "git:status",
  "git:statusAll", "git:switchBranch", "git:syncNow", "git:track", "git:untrack", "git:untrackLoss", "git:updateFromBase",
  "network:get", "network:save",
  "oauth:authorize", "oauth:clear", "oauth:status",
  "schedule:get", "schedule:preview", "schedule:remove", "schedule:save",
  "storage:compact", "storage:getSettings", "storage:preview", "storage:purge", "storage:saveSettings", "storage:usage",
]

/**
 * Every other call the interface can make, by the feature its host would need.
 * The page of a host shows nothing of them.
 */
export const LEFT_OUT: Readonly<Record<Exclude<HostFeature, "folder-window" | "run-files" | "local-paths" | "auto-commit-start">, readonly string[]>> = {
  agents: [
    ...Object.values(AGENT_CHANNELS), ...Object.values(AGENT_STREAM_CHANNELS),
    "mcp:connectAgent", "mcp:disable", "mcp:disconnectAgent", "mcp:enable", "mcp:getStatus", "mcp:listAgentApprovals",
    "mcp:listAgentConnections", "mcp:regenerateToken", "mcp:revokeAgentApproval", "mcp:setAutoApproveAgentRuns",
    GIT_CHANNELS.agentAtWork, GIT_EDITS_SETTLE_REPLY_CHANNEL,
  ],
  updates: ["updates:check", "updates:download", "updates:getStatus", "updates:openLogFile", "updates:openReleasePage", "updates:restartAndInstall", "updates:setPolicy"],
  accounts: [
    "git:cancelSignIn", "git:chooseCodeFolder", "git:clearCodeFolder", "git:codeFolder", "git:codePullRequest", "git:createRepository",
    "git:listAccounts", "git:listOwners", "git:listRepositories", "git:listTaggedWorkspaces", "git:openSignInPage", "git:setAccount", "git:signIn",
  ],
  background: ["background:get", "background:set"],
  "web-interface": Object.values(WEB_INTERFACE_CHANNELS),
  "browser-install": [BROWSER_CHANNELS.installFirefox, BROWSER_CHANNELS.cancelFirefoxInstall, BROWSER_CHANNELS.firefoxInstallStatus],
  "file-choice": [NETWORK_CHANNELS.chooseFile],
}

/** Every call the preload bridges, and so a browser's, can make. */
export function callsOfTheInterface(): string[] {
  const called = new Set<string>()
  const bridges = createBridges({
    call: async (channel) => void called.add(channel) as never,
    // What the interface answers to an event is a call too.
    subscribe: (_channel, callback) => {
      void callback({ requestId: "r", workspaceId: "w" } as never)
      return () => undefined
    },
  })
  for (const bridge of Object.values(bridges)) {
    for (const method of Object.values(bridge) as ((...args: unknown[]) => unknown)[]) method(async () => true, async () => true)
  }
  return [...called, ...Object.values(AGENT_STREAM_CHANNELS)].sort()
}
