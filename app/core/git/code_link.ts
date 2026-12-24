import type { CodeFolder } from "@shared/types/CodeFolder"
import type { CodePullRequest } from "@shared/types/CodePullRequest"
import type { GitAccountRef } from "@shared/types/GitAccountRef"
import { getLogger } from "../logging/logger"
import type { WorkspaceRepository } from "../repositories"
import type { HostCliService } from "./accounts/host_cli_service"
import { readCodeHead } from "./code_folder"
import { remoteWebRepository } from "./pull_request_url"

const log = getLogger("code-link")

/** How long a pull request answer, "none" included, is kept: the window asks every few seconds. */
const PULL_REQUEST_TTL_MS = 60_000

export interface CodeLinkOptions {
  readonly workspaces: Pick<WorkspaceRepository, "getById" | "getCodeFolder" | "setCodeFolder" | "clearCodeFolder">
  /** The workspace's open and main branch and the account its remote is reached as; undefined while it has no history. */
  readonly bindingOf: (workspaceId: string) => { readonly branch: string; readonly baseBranch: string; readonly account: GitAccountRef | null } | undefined
  /** A folder agents already use in the workspace: where the dialog starts. */
  readonly agentFolder: (workspaceId: string) => string | undefined
  /** The OS folder dialog, run in main so the renderer never names a path. */
  readonly pickDirectory: (options: { readonly title: string; readonly defaultPath?: string }) => Promise<string | null>
  /** The URL of `origin` in one config file, read without running anything that file names. */
  readonly originUrl: (configFile: string) => Promise<string | undefined>
  readonly hostCli: Pick<HostCliService, "listAccounts" | "newestPullRequest">
  readonly now?: () => number
}

interface Lookup {
  /** The branch and repository asked about. */
  readonly key: string
  readonly answer: Promise<CodePullRequest | null>
  /** When the answer arrived; never expired while it is on the way. */
  at: number
}

/**
 * A workspace's link to the folder of the user's code, on this computer only.
 * Nothing here writes to that folder, runs git in it, or takes the workspace's
 * git lock.
 */
export class CodeLink {
  private readonly lookups = new Map<string, Lookup>()
  private readonly now: () => number

  public constructor(private readonly options: CodeLinkOptions) {
    this.now = options.now ?? Date.now
  }

  public async codeFolder(workspaceId: string): Promise<CodeFolder | null> {
    const folder = this.options.workspaces.getCodeFolder(workspaceId)
    if (folder === undefined) return null
    const { branch, onMain, problem } = await readCodeHead(folder)
    return { folder, branch, onMain, problem }
  }

  /** Null when the dialog is cancelled; the link there was stays. */
  public async chooseCodeFolder(workspaceId: string): Promise<CodeFolder | null> {
    this.requireWorkspace(workspaceId)
    const current = this.options.workspaces.getCodeFolder(workspaceId) ?? this.options.agentFolder(workspaceId)
    const chosen = await this.options.pickDirectory({
      title: "Choose your code folder",
      ...(current === undefined ? {} : { defaultPath: current }),
    })
    if (chosen === null) return null
    // Asked again: the dialog may outlast the workspace.
    this.requireWorkspace(workspaceId)
    this.options.workspaces.setCodeFolder(workspaceId, chosen)
    return this.codeFolder(workspaceId)
  }

  public clearCodeFolder(workspaceId: string): void {
    this.options.workspaces.clearCodeFolder(workspaceId)
    this.lookups.delete(workspaceId)
  }

  /**
   * The newest pull request, in the code's repository, of the branch named like
   * the workspace's open one. Every reason there is none, failures included, is
   * null: this only ever adds a line to a menu.
   */
  public async codePullRequest(workspaceId: string): Promise<CodePullRequest | null> {
    try {
      return await this.lookUp(workspaceId)
    } catch (error) {
      log.debug("could not look for the code's pull request", error)
      return null
    }
  }

  private async lookUp(workspaceId: string): Promise<CodePullRequest | null> {
    const binding = this.options.bindingOf(workspaceId)
    const folder = this.options.workspaces.getCodeFolder(workspaceId)
    if (folder === undefined || binding === undefined || binding.branch === binding.baseBranch) return null
    const { configFile } = await readCodeHead(folder)
    if (configFile === null) return null
    const origin = await this.options.originUrl(configFile)
    const repository = origin === undefined ? undefined : remoteWebRepository(origin)
    if (repository === undefined) return null

    const key = JSON.stringify([binding.branch, repository.host, repository.path])
    const known = this.lookups.get(workspaceId)
    if (known?.key === key && this.now() - known.at < PULL_REQUEST_TTL_MS) return known.answer
    const lookup: Lookup = { key, answer: this.ask(repository, binding.branch, binding.account), at: Number.POSITIVE_INFINITY }
    this.lookups.set(workspaceId, lookup)
    const settled = (): void => {
      lookup.at = this.now()
    }
    void lookup.answer.then(settled, settled)
    return lookup.answer
  }

  private async ask(
    repository: { readonly host: string; readonly path: string },
    branch: string,
    bound: GitAccountRef | null,
  ): Promise<CodePullRequest | null> {
    try {
      // A repository is often seen by one of a person's accounts and not another: the first that can list it answers.
      let failure: unknown
      for (const account of await this.accountsOn(repository.host, bound)) {
        try {
          const found = await this.options.hostCli.newestPullRequest(account, repository.path, branch)
          const url = found === null ? undefined : pageOn(found.url, repository.host)
          return found === null || url === undefined ? null : { ...found, url }
        } catch (error) {
          failure = error
        }
      }
      if (failure !== undefined) throw failure
      return null
    } catch (error) {
      // Cached like an answer, so an offline machine is not asked about every few seconds.
      log.debug("the code's host did not say whether there is a pull request", error)
      return null
    }
  }

  /** The accounts to ask on `host`: the workspace's, then its other signed-in ones, the tool's default first. */
  private async accountsOn(host: string, bound: GitAccountRef | null): Promise<readonly GitAccountRef[]> {
    const signedIn = (await this.options.hostCli.listAccounts()).accounts
      .filter((account) => account.host === host && account.problem === null)
      .sort((a, b) => Number(b.active) - Number(a.active))
    return bound?.host === host ? [bound, ...signedIn.filter((account) => account.login !== bound.login)] : signedIn
  }

  private requireWorkspace(workspaceId: string): void {
    if (this.options.workspaces.getById(workspaceId) === undefined) throw new Error("That workspace does not exist.")
  }
}

/**
 * The address a host gave is opened in the browser, so it must be an https page
 * of that host; it is returned spelled as the window's link handling reads it.
 */
function pageOn(address: string, host: string): string | undefined {
  if (!URL.canParse(address)) return undefined
  const url = new URL(address)
  return url.protocol === "https:" && url.host === host ? url.href : undefined
}
