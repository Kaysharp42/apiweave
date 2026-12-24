import type { BranchReview } from "@shared/types/BranchReview"
import type { BranchReviewChange } from "@shared/types/BranchReviewChange"
import type { WorkspaceBranch } from "@shared/types/WorkspaceBranch"
import type { WorkspacePendingChange } from "@shared/types/WorkspacePendingChange"
import type { GitMergeTreeResult } from "@shared/git-merge/tree"
import { FORMAT_FILE, FormatFileSchema } from "@shared/workspace-repo/format"
import { ValidationError } from "../ipc/errors"
import { getLogger } from "../logging/logger"
import type { WorkflowRepository, WorkspaceGitRepository, WorkspaceMerge } from "../repositories"
import { BranchStandings, isMerged, mergeAddsNothing, sameFiles, type BranchStanding } from "./branch_merged"
import { editedSinceRun, reviewSecrets } from "./branch_review"
import { GitError } from "./git_errors"
import type { GitSyncGit } from "./git_sync_service"
import type { GitTreeEntry, GitTreeListing } from "./git_types"
import {
  contentFingerprint,
  describePendingChanges,
  diffOtherFiles,
  diffTrees,
  isRecordFile,
  recordIdOfFile,
  treeFingerprint,
} from "./pending_changes"
import { FORMAT_PATHS } from "./format_paths"

const log = getLogger("git-sync")

export interface BranchReaderOptions {
  readonly git: GitSyncGit
  /** The one remote's name. */
  readonly remote: string
  /** The merge of two commits, as a resolve would compute it. */
  readonly computeMerge: (
    merge: WorkspaceMerge,
    directory: string,
  ) => Promise<{ readonly result: GitMergeTreeResult; readonly copies: readonly ReadonlyMap<string, string>[] }>
  readonly workflows: WorkflowRepository
  readonly workspaceGit: WorkspaceGitRepository
  readonly secretsWithValue?: ((workspaceId: string) => ReadonlySet<string>) | undefined
}

/**
 * What can be told about a workspace's branches without changing anything:
 * where each stands against the main branch, and what the open one would bring
 * to it.
 */
export class BranchReader {
  /** Where branch tips stand against the main branch, as far as they have been worked out. */
  private readonly standings = new BranchStandings()

  /** Two commits' merge base never changes, and a merge asks for the same pair more than once. */
  private readonly mergeBases = new Map<string, Promise<string | undefined>>()

  constructor(private readonly options: BranchReaderOptions) {}

  private mergeBase(directory: string, left: string, right: string): Promise<string | undefined> {
    if (left === right) return Promise.resolve(left)
    const key = `${directory} ${[left, right].sort().join(" ")}`
    const known = this.mergeBases.get(key)
    if (known !== undefined) return known
    const found = this.options.git.mergeBase(directory, left, right)
    this.mergeBases.set(key, found)
    // A failure is not an answer: ask again next time.
    found.catch(() => this.mergeBases.delete(key))
    return found
  }

  /** The commits of `branch`, the remote's copy first, without repeating one. */
  tipsOf(refs: ReadonlyMap<string, string>, branch: string): string[] {
    const tips = [refs.get(`refs/remotes/${this.options.remote}/${branch}`), refs.get(`refs/heads/${branch}`)]
    return [...new Set(tips.filter((tip): tip is string => tip !== undefined))]
  }

  /**
   * The copy of the main branch that decides whether work is safe there: the
   * remote's, or this computer's only when the remote has none. Work on an
   * unpushed local main branch can still be discarded.
   */
  publishedMain(refs: ReadonlyMap<string, string>, base: string): string | undefined {
    return this.tipsOf(refs, base)[0]
  }

  /** The main branch's tips, the remote's first, without one the other already contains: two when they have diverged. */
  async baseTips(directory: string, refs: ReadonlyMap<string, string>, base: string): Promise<string[]> {
    const mains = this.tipsOf(refs, base)
    const [remote, local] = mains
    if (remote === undefined || local === undefined) return mains
    const shared = await this.mergeBase(directory, remote, local)
    return shared === local ? [remote] : shared === remote ? [local] : mains
  }

  async contains(directory: string, rev: string, part: string): Promise<boolean> {
    return (await this.mergeBase(directory, part, rev)) === part
  }

  /** Whether `main` is still the merge that brought `tip` in: nothing has happened there since. */
  async isMergeOf(directory: string, main: string, tip: string): Promise<boolean> {
    return (await this.options.git.revParse(directory, `${main}^2`)) === tip
  }

  /** A merge this app has just made holds `tip` as a side parent: nothing to work out. */
  noteMerged(tip: string, main: string): void {
    this.standings.set(tip, [main], "merged")
  }

  /**
   * Where `tip` stands against `main`, kept until either moves. A branch whose
   * files cannot be read is `open`: it must not be taken for merged, and it
   * must not fail the other branches.
   */
  async standingOf(directory: string, main: string | undefined, tip: string): Promise<BranchStanding> {
    if (main === undefined) return "open"
    const known = this.standings.get(tip, [main])
    if (known !== undefined) return known
    const { git } = this.options
    let standing: BranchStanding | undefined = "open"
    const base = await this.mergeBase(directory, main, tip)
    if (base === tip) {
      standing = (await git.firstParentLine(directory, main)).has(tip) ? "no_work" : "merged"
    } else if (base !== undefined) {
      standing = await this.comparedStanding(directory, base, main, tip)
    }
    if (standing === undefined) return "open"
    this.standings.set(tip, [main], standing)
    return standing
  }

  /** Where a tip off the main branch stands, by what merging it would change; undefined when git failed, which may pass. */
  private async comparedStanding(directory: string, base: string, main: string, tip: string): Promise<BranchStanding | undefined> {
    try {
      const merge = { workspaceId: "", baseCommit: base, ourCommit: main, theirCommit: tip, fromBase: false, picks: [] }
      const { result, copies } = await this.options.computeMerge(merge, directory)
      const [before, onMain, onBranch] = copies
      // A merge is computed from files alone, so a link or a submodule the branch changed is looked for separately.
      if (!mergeAddsNothing(result, onMain!) || (await this.holdsBackEntry(directory, base, main, tip))) return "open"
      return sameFiles(before!, onBranch!) ? "no_work" : "merged"
    } catch (error) {
      if (!(error instanceof ValidationError || error instanceof GitError)) throw error
      log.warn(`could not compare ${tip} with the main branch`, error)
      // A tree the format refuses will not pass.
      return error instanceof GitError ? undefined : "open"
    }
  }

  /** Whether `tip` changed a link or a submodule since `base` that `main` does not hold as `tip` does. */
  private async holdsBackEntry(directory: string, base: string, main: string, tip: string): Promise<boolean> {
    const [was, onMain, is] = await Promise.all(
      [base, main, tip].map(async (rev) => {
        const entries = await this.options.git.listTree(directory, rev)
        return new Map(entries.filter(({ mode }) => mode === "120000" || mode === "160000").map(({ path, oid }) => [path, oid]))
      }),
    )
    return [...new Set([...was!.keys(), ...is!.keys()])].some((path) => was!.get(path) !== is!.get(path) && onMain!.get(path) !== is!.get(path))
  }

  /**
   * Which branches' work is already on the main branch. Without `compute` only
   * what an earlier refresh worked out is used, so the first list is never
   * held up; a refresh works out the rest, until something else wants the lock.
   */
  async markMerged(directory: string, base: string, branches: WorkspaceBranch[], compute?: AbortSignal): Promise<WorkspaceBranch[]> {
    const { tips } = await this.options.git.refTips(directory, this.options.remote)
    const main = this.publishedMain(tips, base)
    if (main === undefined) return branches
    const marked: WorkspaceBranch[] = []
    for (const branch of branches) {
      const standings: (BranchStanding | undefined)[] = []
      for (const tip of branch.name === base ? [] : this.tipsOf(tips, branch.name)) {
        let standing = this.standings.get(tip, [main])
        if (standing === undefined && compute !== undefined && !compute.aborted) standing = await this.standingOf(directory, main, tip)
        standings.push(standing)
      }
      marked.push(isMerged(standings) ? { ...branch, merged: true } : branch)
    }
    return marked
  }

  /**
   * The open branch against the main branch: `tree` is the workspace as it
   * would be committed, `head` what its last commit holds. Undefined when there
   * is no main branch to set it against.
   */
  async review(
    directory: string,
    { workspaceId, branch, baseBranch }: { readonly workspaceId: string; readonly branch: string; readonly baseBranch: string },
    tree: ReadonlyMap<string, string>,
    head: readonly GitTreeEntry[],
  ): Promise<BranchReview | undefined> {
    const { git, secretsWithValue } = this.options
    const tip = await git.revParse(directory, "HEAD")
    const { tips } = await git.refTips(directory, this.options.remote)
    const mains = await this.baseTips(directory, tips, baseBranch)
    // Set against the published copy: what only this computer's main branch holds would be pushed by a merge, so it is listed.
    const main = this.publishedMain(tips, baseBranch)
    if (tip === undefined || main === undefined) return undefined
    // What the branch changed is counted from where it last met the main branch, so newer work there is not shown as the branch's.
    const shared = (await this.mergeBase(directory, tip, main)) ?? main
    const against = await git.lsTree(directory, shared, FORMAT_PATHS)
    const pending = await describePendingChanges(tree, against, (oids) => git.readBlobs(directory, oids))
    const uncommitted = diffTrees(tree, head).length > 0
    const standing = await this.standingOf(directory, main, tip)
    const committed = await git.listTree(directory, tip)
    const onMain = await this.recordsAt(directory, main)
    const withValue = secretsWithValue?.(workspaceId)
    return {
      workspaceId,
      branch,
      baseBranch,
      fingerprint: treeFingerprint(main, tree, committed),
      files: diffOtherFiles(await git.listTree(directory, shared), committed),
      changes: pending.map((change) => this.reviewChange(workspaceId, branch, change)),
      secrets:
        withValue === undefined
          ? []
          : reviewSecrets(pending.filter(({ change }) => change !== "deleted").map(({ path }) => path), tree, onMain, withValue),
      behind: await git.countMissing(directory, mains, tip),
      canMerge: uncommitted || standing === "open",
      merged: !uncommitted && standing === "merged",
      upgradesBase: formatVersion(tree.get(FORMAT_FILE)) > formatVersion(onMain.get(FORMAT_FILE)),
    }
  }

  /** The fingerprint of `rev` set against `main`, the same as a review's of the same content. */
  async fingerprintAt(directory: string, main: string, rev: string): Promise<string> {
    return contentFingerprint(main, await this.options.git.listTree(directory, rev))
  }

  /** A commit's records and format file, path to text, and no other file of it; none when they cannot be read. */
  private async recordsAt(directory: string, rev: string): Promise<ReadonlyMap<string, string>> {
    try {
      const wanted: GitTreeListing[] = (await this.options.git.listTree(directory, rev)).filter(
        ({ path }) => path === FORMAT_FILE || isRecordFile(path),
      )
      const blobs = await this.options.git.readBlobs(directory, wanted.map(({ oid }) => oid))
      return new Map(wanted.map(({ path, oid }) => [path, blobs.get(oid) ?? ""]))
    } catch (error) {
      if (!(error instanceof ValidationError || error instanceof GitError)) throw error
      log.warn(`could not read the files of ${rev}`, error)
      return new Map()
    }
  }

  private reviewChange(workspaceId: string, branch: string, change: WorkspacePendingChange): BranchReviewChange {
    const recordId = change.kind === "workspace" ? null : (recordIdOfFile(change.path) ?? null)
    const { workflows, workspaceGit } = this.options
    const workflow = change.kind === "workflow" && change.change !== "deleted" && recordId !== null ? workflows.getById(recordId) : undefined
    const run = workflow === undefined ? undefined : workspaceGit.lastRunOnBranch(workspaceId, workflow.workflowId, branch)
    if (workflow === undefined || run === undefined) return { ...change, recordId, lastRun: null }
    const editedSince = editedSinceRun(workflow, run.workflowRev, (rev) => workflows.contentAtRev(workflow.workflowId, rev))
    return { ...change, recordId, lastRun: { runId: run.runId, status: run.status, startedAt: run.startedAt, editedSince } }
  }
}

/** The repository format a `format.json` names; 0 without one that reads. */
function formatVersion(text: string | undefined): number {
  if (text === undefined) return 0
  try {
    return FormatFileSchema.safeParse(JSON.parse(text)).data?.version ?? 0
  } catch {
    return 0
  }
}
