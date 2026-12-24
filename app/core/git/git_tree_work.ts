import type { GitMergePick } from "@shared/types/GitMergePick"
import { GitMergeInputError, mergeTree, type GitMergeTreeResult } from "@shared/git-merge/tree"
import { FORMAT_FILE, RECORD_FOLDER, WORKSPACE_FILE } from "@shared/workspace-repo/format"
import { ValidationError } from "../ipc/errors"
import { recordIdOfFile } from "./pending_changes"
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
      return withholdTyped(mergeTree(base, ours, theirs, picks), picks)
    } catch (error) {
      if (error instanceof GitMergeInputError) throw new ValidationError(error.message)
      throw error
    }
  },
  dispose: () => undefined,
}

/** A record's file, by its folder: a file elsewhere whose name looks like one is not the format's. */
const RECORD_FILE = new RegExp(`^(?:${Object.values(RECORD_FOLDER).join("|")})/[^/]+\\.json$`)

/**
 * A value the user typed into a merge is content no commit has written yet, and
 * it may be a credential. The records such a value went into are written again
 * the way a commit writes them, read and serialized, so the merge commit
 * withholds what any other commit of that record would. Every other file is
 * a copy's, or made of both copies' fields, and stays as the merge left it.
 *
 * The environments are read along with them: one that extends another must
 * find it in the tree that is read.
 */
function withholdTyped(result: GitMergeTreeResult, picks: readonly GitMergePick[]): GitMergeTreeResult {
  const typed = new Set(picks.filter((pick) => "value" in pick).map((pick) => pick.recordId))
  const rewritten = [...result.files.keys()].filter((file) => RECORD_FILE.test(file) && typed.has(recordIdOfFile(file) ?? ""))
  if (rewritten.length === 0) return result
  const read = new Set([FORMAT_FILE, WORKSPACE_FILE, ...rewritten])
  const tree = new Map([...result.files].filter(([file]) => read.has(file) || file.startsWith(`${RECORD_FOLDER.environment}/`)))
  const written = serializeWorkspace(parseWorkspace(tree))
  const files = new Map(result.files)
  for (const file of rewritten) {
    const text = written.get(file)
    if (text !== undefined) files.set(file, text)
  }
  return { ...result, files }
}
