import type { GitMergePick } from "@shared/types/GitMergePick"
import { GitMergeInputError, mergeTree, type GitMergeTreeResult } from "@shared/git-merge/tree"
import { ValidationError } from "../ipc/errors"
import { parseWorkspace, serializeWorkspace, workspaceSnapshot, type WorkspaceRecords, type WorkspaceSnapshot } from "../services/workspace_repo_format"

/**
 * The CPU-heavy, pure work on workspace trees: no database, git or file system,
 * and only plain data in and out, so it can run on another thread. Every call
 * takes its arguments before it first yields, so what the caller read to pass
 * in is one consistent state.
 */
export interface GitTreeWork {
  /** The repository's files for a workspace's rows. */
  serialize(records: WorkspaceRecords): Promise<Map<string, string>>
  parse(files: ReadonlyMap<string, string>): Promise<WorkspaceSnapshot>
  /** `mergeTree`, rejecting with a ValidationError for a copy that cannot be read. */
  merge(
    base: ReadonlyMap<string, string> | null,
    ours: ReadonlyMap<string, string>,
    theirs: ReadonlyMap<string, string>,
    picks: readonly GitMergePick[],
  ): Promise<GitMergeTreeResult>
  /** Calls still waiting reject, and so do later ones. */
  dispose(): void
}

/** The work on the calling thread: what the worker itself runs, and the default where nothing is being displayed. */
export const inProcessTreeWork: GitTreeWork = {
  serialize: async (records) => serializeWorkspace(workspaceSnapshot(records)),
  parse: async (files) => parseWorkspace(files),
  merge: async (base, ours, theirs, picks) => {
    try {
      return mergeTree(base, ours, theirs, picks)
    } catch (error) {
      if (error instanceof GitMergeInputError) throw new ValidationError(error.message)
      throw error
    }
  },
  dispose: () => undefined,
}
