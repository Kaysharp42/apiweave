import type { GitMergeConflict } from "@shared/types/GitMergeConflict"
import { MAX_FILE_BYTES } from "../services/workspace_repo_format"
import type { GitService } from "./git_service"
import type { GitTreeListing } from "./git_types"

/**
 * The files of a repository the workspace format does not own — a README, CI
 * config, a logo. A merge never reads them: each stands in the trees as its
 * mode and blob id, so one that only one copy changed is taken whole, byte for
 * byte, and a binary one is never decoded as text.
 */

/** What stands in a tree for a file that is not read. */
export function blobRef({ mode, oid }: GitTreeListing): string {
  return `${mode} ${oid}`
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Where the files behind a merge's references are read from. */
interface ConflictSource {
  readonly git: Pick<GitService, "show">
  readonly directory: string
  readonly unread: ReadonlyMap<string, GitTreeListing>
  readonly commits: { readonly base: string | null; readonly ours: string; readonly theirs: string }
}

/** A file's text, or for a binary one and one too large to load a description of it, which is `opaque`. */
async function describeBlob(
  { git, directory }: ConflictSource,
  entry: GitTreeListing,
  rev: string,
  relative: string,
): Promise<{ readonly shown: string; readonly opaque: boolean }> {
  const note = `${size(entry.size)} (${entry.oid.slice(0, 8)})`
  if (entry.size > MAX_FILE_BYTES) return { shown: `Large file, ${note}`, opaque: true }
  const text = (await git.show(directory, rev, relative)) ?? ""
  // Bytes that are not UTF-8 do not measure the same once decoded.
  const binary = text.includes("\0") || Buffer.byteLength(text, "utf8") !== entry.size
  return binary ? { shown: `Binary file, ${note}`, opaque: true } : { shown: text, opaque: false }
}

/** One whole-file conflict with each reference in it replaced by what {@link describeBlob} says. */
async function describeConflict(source: ConflictSource, conflict: GitMergeConflict): Promise<GitMergeConflict> {
  let shown = conflict
  for (const side of ["base", "ours", "theirs"] as const) {
    const ref = conflict[side]
    const entry = typeof ref === "string" ? source.unread.get(ref) : undefined
    const rev = source.commits[side]
    if (entry === undefined || rev === null) continue
    const file = await describeBlob(source, entry, rev, conflict.recordId)
    // Only the two copies to choose between: an ancestor that was binary says nothing about them.
    shown = { ...shown, [side]: file.shown, ...(file.opaque && side !== "base" ? { opaque: true as const } : {}) }
  }
  return shown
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
  const described: GitMergeConflict[] = []
  for (const conflict of conflicts) {
    described.push(conflict.kind === "file" ? await describeConflict({ git, directory, unread, commits }, conflict) : conflict)
  }
  return described
}
