import type { GitMergeConflict } from "@shared/types/GitMergeConflict"
import { ATTRIBUTES_FILE, FORMAT_FILE, WORKSPACE_FILE } from "@shared/workspace-repo/format"
import { MAX_FILE_BYTES } from "../services/workspace_repo_format"
import type { GitService } from "./git_service"
import type { GitTreeListing } from "./git_types"
import { RECORD_FOLDERS } from "./workspace_tree"

/**
 * The files of a repository the workspace format does not own — a README, CI
 * config, a logo. A merge never reads them: each stands in the trees as its
 * mode and blob id, so one that only one copy changed is taken whole, byte for
 * byte, and a binary one is never decoded as text.
 */

/** Whether the format owns `relative`, so that a merge has to read it. */
export function isFormatPath(relative: string): boolean {
  return (
    relative === FORMAT_FILE ||
    relative === ATTRIBUTES_FILE ||
    relative === WORKSPACE_FILE ||
    (RECORD_FOLDERS as readonly string[]).includes(relative.split("/")[0] ?? "") && relative.includes("/")
  )
}

/** What stands in a tree for a file that is not read. */
export function blobRef({ mode, oid }: GitTreeListing): string {
  return `${mode} ${oid}`
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Conflicts on whole files with the references in them replaced by what a
 * person can choose between: a text file's content, and for a binary file, or
 * one too large to load, a line saying which it is.
 */
export async function describeFileConflicts(
  git: Pick<GitService, "show">,
  directory: string,
  conflicts: readonly GitMergeConflict[],
  unread: ReadonlyMap<string, GitTreeListing>,
  commits: { readonly base: string | null; readonly ours: string; readonly theirs: string },
): Promise<GitMergeConflict[]> {
  /** The file's text, or a description of it and `opaque`. */
  const describe = async (entry: GitTreeListing, rev: string, relative: string): Promise<{ readonly shown: string; readonly opaque: boolean }> => {
    const note = `${size(entry.size)} (${entry.oid.slice(0, 8)})`
    if (entry.size > MAX_FILE_BYTES) return { shown: `Large file, ${note}`, opaque: true }
    const text = (await git.show(directory, rev, relative)) ?? ""
    // Bytes that are not UTF-8 do not measure the same once decoded.
    const binary = text.includes("\0") || Buffer.byteLength(text, "utf8") !== entry.size
    return binary ? { shown: `Binary file, ${note}`, opaque: true } : { shown: text, opaque: false }
  }
  const described: GitMergeConflict[] = []
  for (const conflict of conflicts) {
    if (conflict.kind !== "file") {
      described.push(conflict)
      continue
    }
    let shown = conflict
    for (const side of ["base", "ours", "theirs"] as const) {
      const ref = conflict[side]
      const entry = typeof ref === "string" ? unread.get(ref) : undefined
      const rev = commits[side]
      if (entry === undefined || rev === null) continue
      const file = await describe(entry, rev, conflict.recordId)
      // Only the two copies to choose between: an ancestor that was binary says nothing about them.
      shown = { ...shown, [side]: file.shown, ...(file.opaque && side !== "base" ? { opaque: true as const } : {}) }
    }
    described.push(shown)
  }
  return described
}
