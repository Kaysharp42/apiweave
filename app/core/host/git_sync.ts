// fallow-ignore-file code-duplication -- this is a registration table of parallel one-line `handleWorkspace(...)` calls; each channel's handler has its own signature, so a loop would lose the per-channel typing, and `handleWorkspace` already owns the sender guard.
import { mkdirSync } from "node:fs"
import path from "node:path"
import { Worker } from "node:worker_threads"
import type { WebContents } from "electron"
import { z } from "zod"
import type { AgentAtWork } from "@shared/types"
import type { AgentWriteEvent } from "@shared/types/AgentWriteEvent"
import type { GitAccountRef } from "@shared/types/GitAccountRef"
import type { GitCreateRepositoryRequest } from "@shared/types/GitCreateRepositoryRequest"
import type { GitMergePick } from "@shared/types/GitMergePick"
import type { GitProvider } from "@shared/types/GitProvider"
import type { GitSignInPrompt } from "@shared/types/GitSignInPrompt"
import { GitAccountRefSchema, GitHostSchema } from "@shared/zod-schemas/GitAccountRefSchema"
import { GitCreateRepositoryRequestSchema } from "@shared/zod-schemas/GitCreateRepositoryRequestSchema"
import { JsonValueSchema } from "@shared/zod-schemas/JsonValueSchema"
import { isWorkspaceGitMode, type WorkspaceGitMode } from "@shared/types/WorkspaceGitMode"
import type { WorkspaceGitCommitRequest } from "@shared/types/WorkspaceGitCommitRequest"
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus"
import type { SecretRepository } from "../repositories"
import type { PullRequestPageResult } from "@shared/types/PullRequestPageResult"
import type { HostCliService } from "../git/accounts/host_cli_service"
import { assertNetworkRemoteUrl } from "../git/git_arguments"
import { CodeLink, type CodeLinkOptions } from "../git/code_link"
import { secretNamesWithValue } from "../git/branch_secrets"
import { GitIdentityMissingError } from "../git/git_errors"
import { GitService } from "../git/git_service"
import { GitSyncService, type GitSyncRepositories } from "../git/git_sync_service"
import { listTaggedWorkspaces } from "../git/tagged_workspaces"
import { TreeWorkerClient } from "../git/tree_worker_client"
import { GIT_CHANNELS, GIT_SIGN_IN_PROMPT_CHANNEL } from "../ipc/channels"
import { getLogger } from "../logging/logger"
import type { InterfaceClient } from "../web"
import type { PrivilegedCalls } from "./privileged_calls"
import { appName } from "@shared/utils/appName"

const log = getLogger("git-sign-in")

/** What an import from the remote can rewrite: every domain the renderer refetches for an agent's write that the workspace's tree holds. */
export const IMPORTED_DOMAINS = ["workspaces", "projects", "workflows", "environments", "nodePresets"] as const

/**
 * The sync service over the user's own git: clones under `userData/git`, and
 * an empty `userData/git-hooks` as every call's `core.hooksPath`, so no hook —
 * the user's global one included — runs inside a clone.
 *
 * An import from the remote rewrites records under a renderer that did not
 * ask for it, exactly as an agent's MCP write does, and a form still holding
 * the old values would save them back over it. So it is announced the same
 * way: `publishRefresh` gets the coarse event the renderer already refetches
 * its lists for.
 *
 * A workspace bound to an account gets that account's token from `hostCli`,
 * one git call at a time; a host without accounts passes null, and then no `gh`
 * or `glab` is ever run. `busyWith` is why a switch may not replace a
 * workspace's records now, or null; `settleEdits` makes its delayed writes first.
 */
export function createGitSync(
  userDataPath: string,
  /** The built `git-worker.cjs`. */
  workerFile: string,
  repositories: GitSyncRepositories,
  hostCli: HostCliService | null,
  onStatusChanged: (status: WorkspaceGitStatus) => void,
  publishRefresh: (event: AgentWriteEvent) => void,
  busyWith: (workspaceId: string) => string | null,
  settleEdits: (workspaceId: string) => void,
  secrets: SecretRepository,
  stop: AbortSignal | undefined,
  startMode: WorkspaceGitMode | undefined,
): GitSyncService {
  const hooksDir = hooksDirOf(userDataPath)
  mkdirSync(hooksDir, { recursive: true })
  return new GitSyncService({
    startMode,
    cloneRoot: cloneRootOf(userDataPath),
    git: new GitService({ hooksDir, stop }),
    repositories,
    // Serializing a large workspace takes long enough to freeze the window, so it happens off the main thread.
    treeWork: new TreeWorkerClient(() => new Worker(workerFile)),
    onStatusChanged,
    onImported: (workspaceId) => {
      for (const domain of IMPORTED_DOMAINS) publishRefresh({ domain, action: "gitImport", workspaceId })
    },
    // A new workspace exists, so the switcher's list must refetch; nothing else in the app held its records yet.
    onOpened: (workspaceId) => publishRefresh({ domain: "workspaces", action: "gitImport", workspaceId }),
    busyWith,
    settleEdits,
    secretsWithValue: (workspaceId) => secretNamesWithValue(secrets, repositories.environments, workspaceId),
    ...(hostCli === null
      ? {}
      : {
          credentials: (account) => hostCli.token(account),
          providerOf: async (host) => (await hostCli.listAccounts()).accounts.find((account) => account.host === host)?.provider,
        }),
  })
}

/** Where the app keeps its checkouts, one folder for each workspace. */
export const cloneRootOf = (userDataPath: string): string => path.join(userDataPath, "git")

/** Where git calls run with no hooks, and the one that reads a config file runs in no repository. */
const hooksDirOf = (userDataPath: string): string => path.join(userDataPath, "git-hooks")

/** The code folder link: its git call reads one file, from an empty directory of APIWeave's own. */
export function createCodeLink(userDataPath: string, options: Omit<CodeLinkOptions, "originUrl">): CodeLink {
  const neutral = hooksDirOf(userDataPath)
  mkdirSync(neutral, { recursive: true })
  const git = new GitService({ hooksDir: neutral })
  return new CodeLink({ ...options, originUrl: (configFile) => git.originUrl(configFile, neutral) })
}

function workspaceIdOf(value: unknown): string {
  if (typeof value !== "string" || value === "") throw new Error("workspaceId is required")
  return value
}

const CommitRequestSchema = z
  .object({
    message: z.string().optional(),
    identity: z.object({ name: z.string(), email: z.string() }).strict().optional(),
  })
  .strict()

/** The renderer's commit request, checked: `{ message?, identity?: { name, email } }`, or nothing. */
function commitRequestOf(value: unknown): WorkspaceGitCommitRequest {
  return CommitRequestSchema.parse(value ?? {})
}

const RemoteUrlSchema = z.string().min(1, "a remote URL is required").max(2048, "a remote URL is at most 2048 characters")

/** A branch name; git's own ref rules are checked by the service, and this bounds the string before it gets there. */
const BranchSchema = z.string().min(1, "a branch name is required").max(255, "a branch name is at most 255 characters")

const RefreshSchema = z.boolean().optional()

const MergeIntoBaseSchema = z
  .object({
    deleteBranch: z.boolean(),
    fingerprint: z.string().max(128),
    identity: z.object({ name: z.string(), email: z.string() }).strict().optional(),
  })
  .strict()

/** What a warning about a deletion gave, sent back to confirm it. */
const ConfirmSchema = z.string().max(256).optional()
const DeleteBranchSchema = z.object({ confirm: ConfirmSchema }).strict()

/** The host's "new pull request" page, opened by main so no URL from the renderer reaches the browser. */
async function openPullRequestPage(
  gitSync: GitSyncService,
  openExternal: GitSignInPorts["openExternal"],
  workspaceId: string,
  request: WorkspaceGitCommitRequest,
): Promise<PullRequestPageResult> {
  const result = await gitSync.pullRequestPage(workspaceId, request)
  if (result.ok && result.url.startsWith("https://")) await openExternal(result.url)
  return result
}

/** The account a remote is reached as, or null (or nothing) for the user's own credentials. */
const AccountSchema = GitAccountRefSchema.nullable()

function accountOf(value: unknown): GitAccountRef | null {
  return AccountSchema.parse(value ?? null)
}

/** The account a host's API is called as, checked: one of `listAccounts`', naming nothing more. */
function requiredAccountOf(value: unknown): GitAccountRef {
  const checked = GitAccountRefSchema.safeParse(value)
  if (!checked.success) throw new Error(`That is not an account ${appName()} can sign in as.`)
  return checked.data
}

/** A repository to create, checked; a plain sentence for the dialog when it is not one, never a zod error's JSON. */
function createRepositoryRequestOf(value: unknown): GitCreateRepositoryRequest {
  const checked = GitCreateRepositoryRequestSchema.safeParse(value)
  if (!checked.success) throw new Error(`That is not a repository ${appName()} can create: ${checked.error.issues[0]?.message ?? "invalid"}.`)
  return checked.data
}


const MergePickPlace = {
  // A file conflict names its path, which may run to 4096 characters.
  recordId: z.string().min(1).max(4096),
  path: z.string().max(4096),
}

const MergePickSchema = z.union([
  z.object({ ...MergePickPlace, side: z.enum(["ours", "theirs"]) }).strict(),
  z.object({ ...MergePickPlace, value: JsonValueSchema }).strict(),
])

/** A resolution's picks, checked: each names one record or file (by id or path), one path in it, and either the copy that settles it or a value of the user's own. */
const MergePicksSchema = z.array(MergePickSchema).max(10_000)

/** The renderer's picks, checked, or a plain sentence: never a zod error's JSON. */
function mergePicksOf(value: unknown): readonly GitMergePick[] {
  const checked = MergePicksSchema.safeParse(value)
  if (!checked.success) {
    throw new Error(
      `That is not a merge decision ${appName()} can read: each decision names a record, a path in it, and either the copy to keep or a value of your own.`,
    )
  }
  return checked.data
}

const MergeRecordIdsSchema = z
  .array(z.string().min(1, "a record id is required").max(4096))
  .max(500, "at most 500 records are asked about at once")

/** Track, resolving a missing author as the status that asks for one rather than as an error the renderer would have to read. */
async function trackOrAskForAuthor(gitSync: GitSyncService, workspaceId: string): Promise<WorkspaceGitStatus> {
  try {
    return await gitSync.track(workspaceId)
  } catch (error) {
    if (error instanceof GitIdentityMissingError) return gitSync.status(workspaceId)
    throw error
  }
}

/** A call that takes the workspace's id and nothing else. */
function handleWorkspace(calls: Pick<PrivilegedCalls, "handle">, channel: string, call: (workspaceId: string) => unknown): void {
  calls.handle(channel, (workspaceId: unknown) => call(workspaceIdOf(workspaceId)))
}

/**
 * The `__APIWEAVE_GIT__` handlers for version history, which every host has.
 * Like the two below, deliberately off the `core/ipc/handlers/` registry, as
 * `updates:*` and `agents:*` are: the registry is also the MCP bridge's handler
 * list, and an agent that could reach git could connect a remote and push a
 * workspace to a repository it controls.
 */
export function registerHistoryHandlers(
  calls: Pick<PrivilegedCalls, "handle">,
  gitSync: GitSyncService,
  openExternal: GitSignInPorts["openExternal"],
  publishRefresh: (event: AgentWriteEvent) => void,
  /** False: a remote URL from the interface may name no place on this computer. */
  localRemotes: boolean,
): void {
  const remoteUrlOf = (url: unknown): string => {
    const given = RemoteUrlSchema.parse(url)
    return localRemotes ? given : assertNetworkRemoteUrl(given)
  }
  handleWorkspace(calls, GIT_CHANNELS.status, (workspaceId) => gitSync.status(workspaceId))
  calls.handle(GIT_CHANNELS.statusAll, () => gitSync.statusAll())
  handleWorkspace(calls, GIT_CHANNELS.track, (workspaceId) => trackOrAskForAuthor(gitSync, workspaceId))
  handleWorkspace(calls, GIT_CHANNELS.untrackLoss, (workspaceId) => gitSync.untrackLoss(workspaceId))
  calls.handle(
    GIT_CHANNELS.untrack,
    (workspaceId: unknown, confirm: unknown) => gitSync.untrack(workspaceIdOf(workspaceId), ConfirmSchema.parse(confirm ?? undefined)),
  )
  handleWorkspace(calls, GIT_CHANNELS.pendingChanges, (workspaceId) => gitSync.pendingChanges(workspaceId))
  calls.handle(
    GIT_CHANNELS.mergeState,
    (workspaceId: unknown, picks: unknown) =>
      gitSync.mergeState(workspaceIdOf(workspaceId), picks === undefined ? undefined : mergePicksOf(picks)),
  )
  calls.handle(
    GIT_CHANNELS.saveMergePicks,
    (workspaceId: unknown, picks: unknown) =>
      gitSync.saveMergePicks(workspaceIdOf(workspaceId), mergePicksOf(picks)),
  )
  calls.handle(
    GIT_CHANNELS.mergeRecordCommits,
    (workspaceId: unknown, recordIds: unknown) =>
      gitSync.mergeRecordCommits(workspaceIdOf(workspaceId), MergeRecordIdsSchema.parse(recordIds)),
  )
  handleWorkspace(calls, GIT_CHANNELS.abandonMerge, (workspaceId) => gitSync.abandonMerge(workspaceId))
  calls.handle(
    GIT_CHANNELS.resolveMerge,
    (workspaceId: unknown, picks: unknown, request: unknown) =>
      gitSync.resolveMerge(workspaceIdOf(workspaceId), mergePicksOf(picks), commitRequestOf(request)),
  )
  handleWorkspace(calls, GIT_CHANNELS.disconnectRemote, (workspaceId) => gitSync.disconnectRemote(workspaceId))
  handleWorkspace(calls, GIT_CHANNELS.discardLocalChanges, (workspaceId) => gitSync.discardLocalChanges(workspaceId))
  calls.handle(
    GIT_CHANNELS.setMode,
    (workspaceId: unknown, mode: unknown) => {
      if (!isWorkspaceGitMode(mode)) throw new Error(`unknown history mode: ${String(mode)}`)
      return gitSync.setMode(workspaceIdOf(workspaceId), mode)
    },
  )
  calls.handle(
    GIT_CHANNELS.syncNow,
    (workspaceId: unknown, request: unknown) => gitSync.syncNow(workspaceIdOf(workspaceId), commitRequestOf(request)),
  )
  calls.handle(
    GIT_CHANNELS.connectRemote,
    (workspaceId: unknown, url: unknown, account: unknown, branch: unknown) =>
      gitSync.connectRemote(
        workspaceIdOf(workspaceId),
        remoteUrlOf(url),
        accountOf(account),
        branch === undefined || branch === null ? undefined : BranchSchema.parse(branch),
      ),
  )
  calls.handle(
    GIT_CHANNELS.openFromGit,
    (url: unknown, account: unknown, branch: unknown) =>
      gitSync.openFromGit(
        remoteUrlOf(url),
        accountOf(account),
        branch === undefined || branch === null ? undefined : BranchSchema.parse(branch),
      ),
  )
  calls.handle(
    GIT_CHANNELS.listRemoteBranches,
    (url: unknown, account: unknown) =>
      gitSync.listRemoteBranches(remoteUrlOf(url), accountOf(account)),
  )
  calls.handle(
    GIT_CHANNELS.listBranches,
    (workspaceId: unknown, refresh: unknown) => gitSync.listBranches(workspaceIdOf(workspaceId), RefreshSchema.parse(refresh)),
  )
  calls.handle(
    GIT_CHANNELS.switchBranch,
    (workspaceId: unknown, branch: unknown) => gitSync.switchBranch(workspaceIdOf(workspaceId), BranchSchema.parse(branch)),
  )
  calls.handle(
    GIT_CHANNELS.createBranch,
    async (workspaceId: unknown, branch: unknown, from: unknown) => {
      const id = workspaceIdOf(workspaceId)
      const status = await gitSync.createBranch(
        id,
        BranchSchema.parse(branch),
        from === undefined || from === null ? undefined : BranchSchema.parse(from),
      )
      // A branch started from the open one imports nothing, but lists by branch changed: its runs are not the new one's.
      for (const domain of IMPORTED_DOMAINS) publishRefresh({ domain, action: "gitImport", workspaceId: id })
      return status
    },
  )
  calls.handle(
    GIT_CHANNELS.branchReview,
    (workspaceId: unknown, refresh: unknown) => gitSync.branchReview(workspaceIdOf(workspaceId), RefreshSchema.parse(refresh)),
  )
  calls.handle(
    GIT_CHANNELS.updateFromBase,
    (workspaceId: unknown, request: unknown) => gitSync.updateFromBase(workspaceIdOf(workspaceId), commitRequestOf(request)),
  )
  calls.handle(
    GIT_CHANNELS.mergeIntoBase,
    (workspaceId: unknown, request: unknown) => gitSync.mergeIntoBase(workspaceIdOf(workspaceId), MergeIntoBaseSchema.parse(request)),
  )
  calls.handle(
    GIT_CHANNELS.deleteBranch,
    (workspaceId: unknown, name: unknown, options: unknown) => {
      return gitSync.deleteBranch(workspaceIdOf(workspaceId), BranchSchema.parse(name), DeleteBranchSchema.parse(options ?? {}))
    },
  )
  calls.handle(
    GIT_CHANNELS.pullRequestPage,
    (workspaceId: unknown, request: unknown) =>
      openPullRequestPage(gitSync, openExternal, workspaceIdOf(workspaceId), commitRequestOf(request)),
  )
}

/**
 * The calls that use the user's git accounts, and the code folder. Never an
 * agent's: one that could pick an account could push wherever that account can
 * write, and one that could create repositories could publish a workspace.
 */
function registerAccountHandlers(
  calls: Pick<PrivilegedCalls, "handle" | "handleFrom">,
  gitSync: GitSyncService,
  hostCli: HostCliService,
  signInPorts: GitSignInPorts,
  codeLink: CodeLink,
): GitSignIns {
  calls.handle(
    GIT_CHANNELS.setAccount,
    (workspaceId: unknown, account: unknown) => gitSync.setAccount(workspaceIdOf(workspaceId), accountOf(account)),
  )
  handleWorkspace(calls, GIT_CHANNELS.codeFolder, (workspaceId) => codeLink.codeFolder(workspaceId))
  handleWorkspace(calls, GIT_CHANNELS.chooseCodeFolder, (workspaceId) => codeLink.chooseCodeFolder(workspaceId))
  handleWorkspace(calls, GIT_CHANNELS.clearCodeFolder, async (workspaceId) => codeLink.clearCodeFolder(workspaceId))
  handleWorkspace(calls, GIT_CHANNELS.codePullRequest, (workspaceId) => codeLink.codePullRequest(workspaceId))
  calls.handle(GIT_CHANNELS.listAccounts, () => hostCli.listAccounts())
  const signIns = new GitSignIns(hostCli, signInPorts)
  calls.handleFrom(
    GIT_CHANNELS.signIn,
    (client, provider: unknown, host: unknown) => {
      const checkedProvider = GitAccountRefSchema.shape.provider.safeParse(provider)
      if (!checkedProvider.success) throw new Error(`${appName()} signs in to GitHub or GitLab only.`)
      const checkedHost = GitHostSchema.safeParse(host)
      if (!checkedHost.success) throw new Error(`That is not a host name ${appName()} can sign in to, such as github.com or gitlab.example.com.`)
      return signIns.signIn(checkedProvider.data, checkedHost.data, client)
    },
  )
  calls.handleFrom(GIT_CHANNELS.cancelSignIn, (client) => signIns.cancelFor(client))
  calls.handle(GIT_CHANNELS.openSignInPage, () => signIns.openPage())
  calls.handle(GIT_CHANNELS.listOwners, (account: unknown) => hostCli.listOwners(requiredAccountOf(account)))
  calls.handle(
    GIT_CHANNELS.createRepository,
    (account: unknown, request: unknown) =>
      hostCli.createRepository(requiredAccountOf(account), createRepositoryRequestOf(request)),
  )
  calls.handle(GIT_CHANNELS.listRepositories, (account: unknown) => hostCli.listRepositories(requiredAccountOf(account)))
  calls.handle(
    GIT_CHANNELS.listTaggedWorkspaces,
    (account: unknown) => listTaggedWorkspaces(requiredAccountOf(account), { hostCli, gitSync }),
  )
  return signIns
}

/** Every git call of the desktop app. */
export function registerGitHandlers(
  calls: Pick<PrivilegedCalls, "handle" | "handleFrom">,
  gitSync: GitSyncService,
  hostCli: HostCliService,
  signInPorts: GitSignInPorts,
  agentAtWork: (workspaceId: string) => AgentAtWork | null,
  codeLink: CodeLink,
  publishRefresh: (event: AgentWriteEvent) => void,
): GitSignIns {
  registerHistoryHandlers(calls, gitSync, signInPorts.openExternal, publishRefresh, true)
  calls.handle(GIT_CHANNELS.agentAtWork, (workspaceId: unknown) => agentAtWork(workspaceIdOf(workspaceId)))
  return registerAccountHandlers(calls, gitSync, hostCli, signInPorts, codeLink)
}

/**
 * A sign-in's dialog lives in the window's document. Once the document goes
 * — a reload, a crash — nothing can show its code or cancel it, so `cancel`
 * is called and its gh or glab stopped rather than left waiting for a code
 * nobody sees. A navigation within the document (a hash or history change)
 * or in a sub-frame leaves the dialog where it is, and the sign-in running.
 */
export function cancelSignInWhenDocumentGoes(contents: Pick<WebContents, "on">, cancel: () => void): void {
  contents.on("render-process-gone", () => cancel())
  contents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) cancel()
  })
}

/** What a sign-in needs from the composition root. */
export interface GitSignInPorts {
  /** Opens a page in the user's browser (`shell.openExternal`). */
  readonly openExternal: (url: string) => Promise<void>
  /** Brings the interface that asked back to the front, where it can be, once the browser part is done. */
  readonly focus: (client: InterfaceClient) => void
}

/** One sign-in's tool: how to stop it, the page it printed, and when it has ended. */
interface SignInSession {
  readonly controller: AbortController
  /** Whose dialog shows the code. */
  readonly client: InterfaceClient
  url: string | null
  settled: Promise<void>
}

/**
 * The one sign-in that may run at a time. Main opens the page the tool
 * printed, and is the only one that can: "Open browser again" asks main to
 * reopen the page it holds, so no URL from the renderer ever reaches
 * `openExternal`. {@link cancel} kills the tool's process tree, as do a new
 * sign-in, the window reloading or its renderer dying, and quitting the app.
 */
export class GitSignIns {
  private current: SignInSession | undefined

  public constructor(
    private readonly hostCli: HostCliService,
    private readonly ports: GitSignInPorts,
  ) {}

  /**
   * A new sign-in replaces one still waiting: only the user's own window and
   * browser can ask, so the one waiting is a dialog they left behind, and would
   * otherwise hold the tool, and lock out every new attempt, until its code
   * expired.
   */
  public signIn(provider: GitProvider, host: string, client: InterfaceClient): Promise<GitAccountRef> {
    // Current at once, before the one it replaces has gone: a Cancel pressed
    // while that tool is still exiting is for this sign-in, and must stop it
    // before its own tool ever starts.
    const previous = this.current
    const session: SignInSession = { controller: new AbortController(), client, url: null, settled: Promise.resolve() }
    this.current = session
    const running = this.replaceAndRun(session, previous, provider, host)
    session.settled = running.then(
      () => undefined,
      () => undefined,
    )
    return running.finally(() => {
      if (this.current === session) this.current = undefined
    })
  }

  private async replaceAndRun(session: SignInSession, previous: SignInSession | undefined, provider: GitProvider, host: string): Promise<GitAccountRef> {
    if (previous !== undefined) {
      previous.controller.abort()
      await previous.settled
    }
    if (session.controller.signal.aborted) throw new Error("Sign-in was cancelled.")
    const account = await this.hostCli.signIn(provider, host, {
      signal: session.controller.signal,
      onPrompt: ({ code, url }) => {
        session.url = url
        session.client.send(GIT_SIGN_IN_PROMPT_CHANNEL, { provider, host, code, url } satisfies GitSignInPrompt)
        this.openQuietly(url)
      },
    })
    this.ports.focus(session.client)
    return account
  }

  /** Stop the sign-in in progress, if any — its `signIn` rejects as cancelled — and resolve once its tool has gone. */
  public async cancel(): Promise<void> {
    const session = this.current
    if (session === undefined) return
    session.controller.abort()
    await session.settled
  }

  /** Stop the sign-in in progress if this interface started it: its dialog was cancelled, or is gone. */
  public async cancelFor(client: InterfaceClient): Promise<void> {
    if (this.current?.client === client) await this.cancel()
  }

  /** Open the page of the sign-in in progress again, once the tool has printed one. */
  public openPage(): void {
    const url = this.current?.url ?? null
    if (url !== null) this.openQuietly(url)
  }

  /** A browser that does not open is not a failed sign-in: the dialog shows the page to open by hand. */
  private openQuietly(url: string): void {
    void this.ports.openExternal(url).catch((error: unknown) => log.warn("could not open the sign-in page in the browser", error))
  }
}
