import { readFileSync, statSync } from "node:fs"
import path from "node:path"

/** A `.git` or `HEAD` file is one short line; anything longer is not one. */
const MAX_BYTES = 4096

/**
 * The branch checked out in the repository holding `folder`, or null when there
 * is none or HEAD is detached. Reads files only: running git there would run
 * whatever the folder's configuration names.
 */
export function codeBranch(folder: string): string | null {
  for (let directory = folder; ; directory = path.dirname(directory)) {
    const gitDir = gitDirOf(directory)
    if (gitDir !== undefined) {
      const branch = /^ref: refs\/heads\/(.+)$/.exec(shortLine(path.join(gitDir, "HEAD")) ?? "")?.[1]
      // A reftable repository keeps this placeholder in HEAD, not the branch.
      return branch === undefined || branch === ".invalid" ? null : branch
    }
    if (path.dirname(directory) === directory) return null
  }
}

/** Where `directory`'s repository keeps HEAD: `.git` itself, or what a worktree's `.git` file points at. */
function gitDirOf(directory: string): string | undefined {
  const dotGit = path.join(directory, ".git")
  let stats
  try {
    stats = statSync(dotGit, { throwIfNoEntry: false })
  } catch {
    // A link that loops: not a repository.
    return undefined
  }
  if (stats === undefined) return undefined
  if (stats.isDirectory()) return dotGit
  const target = /^gitdir: (.+)$/.exec(shortLine(dotGit) ?? "")?.[1]
  // Never a network path: opening one would sign in to a host the folder chose.
  return target === undefined || /^[\\/]{2}/.test(target) ? undefined : path.resolve(directory, target)
}

function shortLine(file: string): string | undefined {
  try {
    const stats = statSync(file)
    return stats.isFile() && stats.size <= MAX_BYTES ? readFileSync(file, "utf8").trim() : undefined
  } catch {
    return undefined
  }
}
