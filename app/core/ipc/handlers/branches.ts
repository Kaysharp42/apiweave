import { z } from "zod"
import type { AgentBranchChange, BranchReview, GitBranchRefusal, GitMergePick } from "@shared/types"
import type { GitMergeState } from "@shared/types/GitMergeState"
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus"
import { hideWorkflowCredentials } from "@shared/credentials/hide_workflow"
import { splitPath } from "@shared/workspace-repo/paths"
import { JsonValueSchema } from "@shared/zod-schemas/JsonValueSchema"
import { GitError, GitIdentityMissingError } from "../../git/git_errors"
import { awaitWithin } from "../../git/git_process"
import type { AgentGitCall, GitSyncService } from "../../git/git_sync_service"
import { getLogger } from "../../logging/logger"
import { movedMessage } from "../../mcp/agent_branch_guard"
import { SECRET_PLACEHOLDER } from "../../services/secret_utils"
import { ConflictError } from "../errors"
import type { HandlerContext } from "../router"
import type { IpcRouter } from "../router"
import type { HandlerDeps } from "./common"

const log = getLogger("agent-branches")

/** The most branches, changes and conflicts one call lists. */
const LIST_LIMIT = 50
/** A conflicting value longer than this, as JSON, is cut: a side can still be picked. */
const VALUE_LIMIT = 2000
/**
 * How long opening a branch this computer lacks waits to hear of it from the
 * remote. A create then asks for the remote's names, for 5 s more at most.
 */
const REFRESH_WAIT_MS = 4_000
/** A merge that finds the branch or main moved under it is reviewed and tried this many times. */
const MERGE_ATTEMPTS = 3
const RETRIABLE: ReadonlySet<string> = new Set(["changed", "behind_base", "remote_moved", "edited"])

/** What the agent branch tools need from the app. */
export interface BranchHandlerDeps {
  /** Null until version history has started, which is after the window. */
  readonly git: () => Pick<
    GitSyncService,
    | "status"
    | "listBranches"
    | "switchBranch"
    | "createBranch"
    | "branchReview"
    | "updateFromBase"
    | "mergeIntoBase"
    | "mergeState"
    | "resolveMerge"
    | "abandonMerge"
    | "deleteBranch"
    | "pullRequestPage"
  > | null
  /**
   * Ask the window to save its unsaved canvas edits, then run `work`, told
   * whether nothing is left unsaved. The window holds its saves until `work` is
   * over.
   */
  readonly withWindowEdits: <T>(workspaceId: string, work: (saved: boolean) => Promise<T>) => Promise<T>
  /** Told when an agent has opened another branch, or merged one. */
  readonly onAgentBranch: (change: AgentBranchChange) => void
}

type Git = NonNullable<ReturnType<BranchHandlerDeps["git"]>>

const ws = z.string().min(1)
const branchName = z.string().min(1).max(255)
const place = { recordId: z.string().min(1), path: z.string() }
const pick = z.union([
  z.object({ ...place, side: z.enum(["ours", "theirs"]) }).strict(),
  z.object({ ...place, value: JsonValueSchema }).strict(),
])

const StatusOutput = z
  .object({
    tracked: z.boolean(),
    branch: z.string().nullable(),
    mainBranch: z.string().nullable(),
    branches: z.array(z.object({ name: z.string(), open: z.boolean(), merged: z.boolean().optional() }).strict()),
    moreBranches: z.number().int().nonnegative(),
    changes: z.array(z.object({ name: z.string(), kind: z.string(), change: z.string() }).strict()).nullable(),
    moreChanges: z.number().int().nonnegative(),
    /** Secrets the open branch needs that this computer lacks or main does not know. */
    secrets: z.array(z.object({ name: z.string(), state: z.string() }).strict()),
    /** Merging moves main to a newer format; null when it cannot be worked out. */
    upgradesBase: z.boolean().nullable(),
  })
  .strict()

const MergeOutput = z
  .object({
    merged: z.boolean(),
    /** The branch open now. */
    branch: z.string(),
    mainBranch: z.string(),
    /** What happened, and what to do next when not merged. */
    message: z.string(),
    mergedBranch: z.string().optional(),
    deleted: z.boolean().optional(),
    secrets: z.array(z.object({ name: z.string(), state: z.string() }).strict()).optional(),
    files: z.array(z.object({ path: z.string(), change: z.string() }).strict()).optional(),
    upgradesBase: z.boolean().optional(),
    conflicts: z.array(z.record(z.string(), z.unknown())).optional(),
    moreConflicts: z.number().int().nonnegative().optional(),
    /** Conflicts left out of the list because a pick is saved for them, and those picks. */
    pickedConflicts: z.number().int().nonnegative().optional(),
    picks: z.array(z.record(z.string(), z.unknown())).optional(),
    pullRequestUrl: z.string().optional(),
  })
  .strict()

type MergeOutput = z.infer<typeof MergeOutput>

/**
 * The only git an agent reaches: see the workspace's branches, open or start
 * one, merge it into main, and delete a merged one. All refuse a call that is
 * not an agent's, because the router also serves browsers on the web
 * interface, which must not reach git.
 */
export function registerBranchHandlers(router: IpcRouter, deps: HandlerDeps): void {
  const gitFor = async (workspaceId: string, context: HandlerContext | undefined) => {
    if (context?.agent === undefined) {
      throw new ConflictError("Branch tools are for agents over MCP. In APIWeave, use the workspace menu.")
    }
    await deps.workspaces.get(workspaceId)
    const git = deps.branches?.git()
    if (git === null || git === undefined) throw new ConflictError("Version history is not ready yet. Try again in a moment.")
    return { git, agent: context.agent }
  }

  /** The status of a workspace that has branches. */
  const trackedStatus = async (git: Git, workspaceId: string) => {
    const status = await git.status(workspaceId)
    if (!status.tracked) {
      throw new ConflictError("This workspace has no version history, so it has no branches. Just use it as it is.")
    }
    return status
  }

  router.register("branches", "status", {
    input: z.object({ workspaceId: ws }).strict(),
    output: StatusOutput,
    handle: async ({ workspaceId }, context) => {
      const { git } = await gitFor(workspaceId, context)
      return withoutLocalDetail(async () => {
        const status = await git.status(workspaceId)
        if (!status.tracked) {
          const none = { branches: [], moreBranches: 0, changes: [], moreChanges: 0, secrets: [], upgradesBase: false }
          return { tracked: false, branch: null, mainBranch: null, ...none }
        }
        const { branch, baseBranch } = status
        const all = await git.listBranches(workspaceId, true)
        // The open branch and the main one stay in the list however long it is.
        const first = (name: string): number => (name === branch ? 0 : name === baseBranch ? 1 : 2)
        const listed = [...all].sort((a, b) => first(a.name) - first(b.name)).slice(0, LIST_LIMIT)
        const review = branch === baseBranch ? undefined : await reviewed(git, workspaceId)
        const changes = review === null ? null : (review?.changes.map(({ name, kind, change }) => ({ name, kind, change })) ?? [])
        const facts = review === null || review === undefined ? undefined : reviewFacts(review)
        return {
          tracked: true,
          branch,
          mainBranch: baseBranch,
          branches: listed.map(({ name, merged }) => ({ name, open: name === branch, ...(merged === undefined ? {} : { merged }) })),
          moreBranches: all.length - listed.length,
          changes: changes === null ? null : changes.slice(0, LIST_LIMIT),
          moreChanges: Math.max(0, (changes?.length ?? 0) - LIST_LIMIT),
          secrets: facts?.secrets ?? [],
          upgradesBase: review === null ? null : (facts?.upgradesBase ?? false),
        }
      })
    },
  })

  router.register("branches", "use", {
    input: z
      .object({
        workspaceId: ws,
        branch: branchName,
        /** Where a new branch starts; the open one when absent. */
        from: branchName.optional(),
      })
      .strict(),
    output: z
      .object({
        branch: z.string(),
        mainBranch: z.string(),
        previousBranch: z.string(),
        created: z.boolean(),
        /** Set, with `message`, when the new branch holds another branch's work. */
        startedFrom: z.string().optional(),
        message: z.string().optional(),
      })
      .strict(),
    handle: async ({ workspaceId, branch, from }, context) => {
      const { git, agent } = await gitFor(workspaceId, context)
      return withoutLocalDetail(async () => {
        const before = await trackedStatus(git, workspaceId)
        const result = { branch, mainBranch: before.baseBranch, previousBranch: before.branch, created: false }
        const signal = context?.signal
        const call: AgentGitCall = { expected: before.branch, signal }
        // A new branch starts from the one the agent works on, also when the user has opened another since.
        const source = from ?? context?.agentBranch ?? before.branch
        if (branch === before.branch) return result
        if (before.state === "merging") {
          throw new ConflictError(
            before.fromBranch === undefined
              ? "A merge with the remote copy is waiting in this workspace. Ask the user to resolve or cancel it in APIWeave."
              : `A merge of ${before.fromBranch} into ${before.branch} is waiting. Call branches_merge to see its conflicts and settle it. If you did not start it, ask the user first.`,
          )
        }
        const has = async (refresh: boolean): Promise<boolean> =>
          (await git.listBranches(workspaceId, refresh)).some(({ name }) => name === branch)
        // A branch this computer has opens without the network. A remote that fails or is slow leaves what is known here.
        let found = await has(false)
        if (!found) {
          await awaitWithin(
            has(true).then((listed) => (found = listed)),
            REFRESH_WAIT_MS,
          )
        }
        // Settled now: an answer that comes later must not change what is done.
        const exists = found
        await deps.branches!.withWindowEdits(workspaceId, async (saved) => {
          assertSaved(saved)
          signal?.throwIfAborted()
          const opened = exists
            ? await git.switchBranch(workspaceId, branch, call)
            : await git.createBranch(workspaceId, branch, source === before.branch ? undefined : source, call)
          // The remote may spell the branch in another case than was asked for.
          result.branch = opened.branch
          result.created = !exists
          deps.branches!.onAgentBranch({
            workspaceId,
            agent,
            branch: result.branch,
            previousBranch: before.branch,
            // To the window, `created` means the records are the same: not so when started elsewhere.
            created: result.created && source === before.branch,
            merged: false,
          })
        })
        if (!result.created || source === before.baseBranch) return result
        const main = JSON.stringify(before.baseBranch)
        return {
          ...result,
          startedFrom: source,
          message:
            `${JSON.stringify(result.branch)} was started from ${JSON.stringify(source)} and holds its work, which merging into ${main} would bring along. `
            + `If that work should not come with it, call branches_use with another name and from: ${main}.`,
        }
      })
    },
  })

  router.register("branches", "merge", {
    input: z
      .object({
        workspaceId: ws,
        /** When given, must be the open branch. */
        branch: branchName.optional(),
        picks: z.array(pick).max(1000).optional(),
        cancel: z.boolean().optional(),
        deleteBranch: z.boolean().optional(),
      })
      .strict(),
    output: MergeOutput,
    handle: async ({ workspaceId, branch, picks, cancel, deleteBranch = false }, context) => {
      const { git, agent } = await gitFor(workspaceId, context)
      return withoutLocalDetail(async (): Promise<MergeOutput> => {
        const status = await trackedStatus(git, workspaceId)
        const { branch: open, baseBranch: main } = status
        // Read after the guard's check: a branch the user opened in between is not the agent's to merge.
        const mine = context?.agentBranch ?? open
        if (mine !== open) throw new ConflictError(movedMessage(mine, open))
        const waiting = status.state === "merging"
        assertMergeable(status, { branch, picking: picks !== undefined, cancel: cancel === true })
        const here = { branch: open, mainBranch: main }
        const signal = context?.signal
        // Only shows what is waiting: nothing changes, so the window is not asked.
        if (waiting && picks === undefined && cancel !== true) return conflictResult(await git.mergeState(workspaceId), here)
        if (cancel === true) {
          // Drops the merge and leaves every record as it is, so the window is not asked either.
          await git.abandonMerge(workspaceId, { expected: open, signal })
          return { ...here, merged: false, message: `Cancelled. ${open} is as it was before updating from ${main}.` }
        }
        // What is unsaved now is saved before anything is read; each step that changes records asks and holds again.
        const { withWindowEdits, onAgentBranch } = deps.branches!
        await withWindowEdits(workspaceId, async (saved) => assertSaved(saved))
        let told = false
        const tell = (openNow: string): void => {
          if (told) return
          told = true
          onAgentBranch({ workspaceId, agent, branch: openNow, previousBranch: open, created: false, merged: true })
        }
        const hold: AgentGitCall["hold"] = (work) =>
          withWindowEdits(workspaceId, async (saved) => {
            assertSaved(saved)
            const done = await work()
            // Told before the window may save again.
            const { branch: openNow } = await git.status(workspaceId)
            if (openNow !== open) tell(openNow)
            return done
          })
        const call: AgentGitCall = { expected: open, signal, hold }
        if (waiting) {
          const left = await resolvePicks(git, workspaceId, picks as GitMergePick[], call)
          if (left !== null) return conflictResult(left, here)
        }
        return mergeIntoMain(git, workspaceId, here, deleteBranch, call, tell)
      })
    },
  })

  router.register("branches", "delete", {
    input: z.object({ workspaceId: ws, branch: branchName }).strict(),
    output: z.object({ deleted: z.literal(true), branch: z.string() }).strict(),
    handle: async ({ workspaceId, branch }, context) => {
      const { git } = await gitFor(workspaceId, context)
      return withoutLocalDetail(async () => {
        await trackedStatus(git, workspaceId)
        // Without `confirm`, a branch holding work that main lacks stays.
        const result = await git.deleteBranch(workspaceId, branch)
        if (!result.ok) {
          if (result.code !== "unmerged") throw refused(result)
          throw new ConflictError(
            `${result.message} Deleting it would lose that work and its runs, so only the user can, in APIWeave. Merge it first with branches_merge if the user wants it kept.`,
          )
        }
        return { deleted: true as const, branch }
      })
    },
  })
}

/** Refuses a `branches_merge` that does not fit where the workspace is. */
function assertMergeable(
  { branch: open, baseBranch: main, state, fromBranch }: WorkspaceGitStatus,
  { branch, picking, cancel }: { readonly branch: string | undefined; readonly picking: boolean; readonly cancel: boolean },
): void {
  if (branch !== undefined && branch !== open) {
    throw new ConflictError(
      `branches_merge merges the open branch, ${JSON.stringify(open)}, not ${JSON.stringify(branch)}. Call branches_use with ${JSON.stringify(branch)} first.`,
    )
  }
  if (state === "merging") {
    if (fromBranch !== undefined) return
    throw new ConflictError("A merge with the remote copy is waiting. Only the user can settle it: ask them to, in APIWeave.")
  }
  if (cancel || picking) throw new ConflictError("No merge is waiting. Call branches_merge without picks or cancel.")
  if (open === main) throw new ConflictError(`${main} is open. Call branches_use with the branch to merge, then retry.`)
}

/** Settle the waiting update with these picks; what still conflicts, or null once it is merged. */
async function resolvePicks(git: Git, workspaceId: string, picks: readonly GitMergePick[], call: AgentGitCall): Promise<GitMergeState | null> {
  // The picks stored by an earlier call stay unless this one replaces them.
  const stored = (await git.mergeState(workspaceId)).picks
  const all = new Map([...stored, ...picks].map((one) => [placeOf(one), one]))
  const status = await git.resolveMerge(workspaceId, [...all.values()], {}, call)
  if (status.state !== "merging") return null
  if (status.fromBranch === undefined) {
    throw new ConflictError("The update from main is done, but the merge now waiting is with the remote copy of this branch. Only the user can settle that one, in APIWeave.")
  }
  if (status.lastError !== null) throw new ConflictError(`The merge was not finished: ${status.lastError.message}`)
  return git.mergeState(workspaceId)
}

/** Merge the open branch into main, updating it from main first, and tried again when either moves meanwhile. */
async function mergeIntoMain(
  git: Git,
  workspaceId: string,
  here: { readonly branch: string; readonly mainBranch: string },
  deleteBranch: boolean,
  call: AgentGitCall,
  tell: (openNow: string) => void,
): Promise<MergeOutput> {
  for (let attempt = 0; attempt < MERGE_ATTEMPTS; attempt++) {
    call.signal?.throwIfAborted()
    const done = await mergeOnce(git, workspaceId, here, deleteBranch, call, tell)
    if (done !== undefined) return done
  }
  throw new ConflictError(`${here.branch} or ${here.mainBranch} kept changing, so nothing was merged into ${here.mainBranch}. Try branches_merge again in a moment.`)
}

/** One attempt at {@link mergeIntoMain}; undefined when it has to be tried again. */
async function mergeOnce(
  git: Git,
  workspaceId: string,
  here: { readonly branch: string; readonly mainBranch: string },
  deleteBranch: boolean,
  call: AgentGitCall,
  tell: (openNow: string) => void,
): Promise<MergeOutput | undefined> {
  const { branch: open, mainBranch: main } = here
  const reviewed = await git.branchReview(workspaceId, true)
  if (!reviewed.ok) throw refused(reviewed)
  // A branch already on main is only left to finish: updating it first would hide that.
  if (reviewed.review.behind > 0 && !reviewed.review.merged) {
    const updated = await git.updateFromBase(workspaceId, {}, call)
    if (!updated.ok) throw refused(updated)
    if (updated.status.state === "merging") return conflictResult(await git.mergeState(workspaceId), here)
    // The next attempt reviews what the update left.
    return undefined
  }
  call.signal?.throwIfAborted()
  const result = await git.mergeIntoBase(workspaceId, { deleteBranch, fingerprint: reviewed.review.fingerprint }, call)
  if (result.ok) {
    const now = result.status.branch
    tell(now)
    return {
      merged: true,
      branch: now,
      mainBranch: main,
      mergedBranch: open,
      deleted: result.deleted,
      message: [`Merged ${open} into ${main}. ${now} is open now.`, result.notice].filter(Boolean).join(" "),
      ...reviewFacts(reviewed.review),
    }
  }
  if (result.code === "push_refused") return pullRequestResult(git, workspaceId, here, call)
  if (!RETRIABLE.has(result.code)) throw refused(result)
  return undefined
}

function assertSaved(saved: boolean): void {
  if (!saved) {
    throw new ConflictError("APIWeave has unsaved canvas edits that it could not save. Ask the user to save or discard them, then retry.")
  }
}

/** The engine's refusal, with what an agent can do about it. */
function refused({ code, message }: GitBranchRefusal): ConflictError {
  const next: Partial<Record<GitBranchRefusal["code"], string>> = {
    busy: "Retry once that has finished.",
    offline: "Retry when the remote can be reached.",
    edited: "Retry in a moment.",
    remote_moved: "Retry.",
    branch_diverged: "Ask the user to sync it in APIWeave.",
    base_diverged: "Ask the user to open the main branch and sync it in APIWeave.",
    author_needed: "Ask the user to set their name and email in APIWeave.",
    merging: "Call branches_merge to see it, or ask the user.",
  }
  return new ConflictError([message, next[code]].filter(Boolean).join(" "))
}

/** A git or file system error names local paths, which hold the user's name: the log gets it, the agent does not. */
async function withoutLocalDetail<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof GitIdentityMissingError) {
      throw new ConflictError("Git has no name and email to commit as. Ask the user to set them in APIWeave, then retry.")
    }
    if (!(error instanceof GitError) && (error as NodeJS.ErrnoException).syscall === undefined) throw error
    log.warn("a branch tool failed in git", error)
    throw new ConflictError("Git could not do that. APIWeave's log has the details: ask the user to check it.")
  }
}

function placeOf({ recordId, path }: { readonly recordId: string; readonly path: string }): string {
  return `${recordId}\n${path}`
}

/** A conflict, or a pick for one, with the credentials in the pieces of the record it holds hidden. */
function hidden<T extends { readonly path: string }>(record: T, keys: readonly string[]): T {
  const entry: Record<string, unknown> = { ...record }
  for (const key of keys) {
    if (entry[key] !== undefined) entry[key] = hiddenPiece(record.path, entry[key])
  }
  return entry as T
}

function hiddenPiece(path: string, value: unknown): unknown {
  // A step's value or text does not say by itself whether it is typed into a password box.
  if (/(?:^|\.)config\.(?:.*\.)?(?:value|text)$/.test(path)) return SECRET_PLACEHOLDER
  // Put back under the names of its path, so that they are judged with it.
  const names = splitPath(path)
  let read = hideWorkflowCredentials(names.reduceRight((inner, name) => ({ [name]: inner }), value), SECRET_PLACEHOLDER)
  for (const name of names) read = (read as Record<string, unknown>)[name]
  return read
}

/** `record` with any of these values that is too long cut to a piece of its JSON. */
function cut(record: object, keys: readonly string[]): Record<string, unknown> {
  const entry: Record<string, unknown> = { ...record }
  for (const key of keys) {
    const text = JSON.stringify(entry[key])
    if (text !== undefined && text.length > VALUE_LIMIT) entry[key] = `${text.slice(0, VALUE_LIMIT)}… (cut)`
  }
  return entry
}

function conflictResult(state: GitMergeState, here: { readonly branch: string; readonly mainBranch: string }): MergeOutput {
  const { conflicts, picks } = state
  // Only what the saved picks really settle is left out, so that the rest, and those past the limit, come into view.
  const unsettled = state.unsettled ?? conflicts
  const left = new Set(unsettled.map(placeOf))
  const pickedConflicts = conflicts.filter(
    (conflict) => !left.has(placeOf(conflict)) && !unsettled.some((other) => other.recordId === conflict.recordId && other.invalid !== undefined),
  ).length
  return {
    ...here,
    merged: false,
    conflicts: unsettled.slice(0, LIST_LIMIT).map((conflict) => cut(hidden(conflict, ["base", "ours", "theirs"]), ["base", "ours", "theirs"])),
    moreConflicts: Math.max(0, unsettled.length - LIST_LIMIT),
    pickedConflicts,
    picks: picks.slice(0, LIST_LIMIT).map((one) => cut(hidden(one, ["value"]), ["value"])),
    message: [
      `Updating ${here.branch} from ${here.mainBranch} conflicts. In each, ours is ${here.branch} and theirs is ${here.mainBranch}.`,
      "Call branches_merge again with picks, one per conflict ({recordId, path, side} or {recordId, path, value}); ask the user when it is not clear which to keep.",
      pickedConflicts === 0 ? "" : `${pickedConflicts} already have a saved pick (in picks) and are not listed; send one again only to replace it.`,
      unsettled.some((conflict) => conflict.invalid !== undefined) ? "One marked invalid has a pick that does not fit: send another for that place, or keep one whole copy (path \"\")." : "",
      pickedConflicts > 0 && unsettled.length === 0 ? "Call with picks: [] to finish with the saved ones." : "",
      "cancel: true drops the merge. If you did not start it, ask the user before cancelling it or replacing a saved pick.",
    ]
      .filter(Boolean)
      .join(" "),
  }
}

async function pullRequestResult(
  git: Git,
  workspaceId: string,
  here: { readonly branch: string; readonly mainBranch: string },
  call: AgentGitCall,
): Promise<MergeOutput> {
  const page = await git.pullRequestPage(workspaceId, {}, { expected: call.expected, signal: call.signal })
  return {
    ...here,
    merged: false,
    message:
      `The host did not accept a push to ${here.mainBranch} (it is protected, or the account may not push). `
      + `${here.branch} has to be merged with a pull request${page.ok ? ": give the user the address." : `, and APIWeave could not give its address: ${page.message}`}`,
    ...(page.ok ? { pullRequestUrl: page.url } : {}),
  }
}

/** What the review page shows the user before a merge; the merge itself asks for none of it. */
function reviewFacts({ secrets, files, upgradesBase }: BranchReview): Required<Pick<MergeOutput, "secrets" | "files" | "upgradesBase">> {
  return {
    secrets: secrets.slice(0, LIST_LIMIT).map(({ name, state }) => ({ name, state })),
    files: files.slice(0, LIST_LIMIT).map(({ path, change }) => ({ path, change })),
    upgradesBase,
  }
}

/** The open branch set against main, or null when that cannot be worked out. A read: no owed layout is applied. */
async function reviewed(git: Git, workspaceId: string): Promise<BranchReview | null> {
  try {
    const result = await git.branchReview(workspaceId, false, false)
    return result.ok ? result.review : null
  } catch {
    return null
  }
}
