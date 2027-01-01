import { lstat, realpath, stat } from "node:fs/promises"
import path from "node:path"
import { testFiles, testFolders } from "../cli/test_files"
import { getLogger } from "../logging/logger"
import { isNetworkPath } from "../git/code_folder"
import type { RunFilesQuestion, SchedulerDeps } from "../runner/scheduler"
import { cloneRootOf } from "./git_sync"

const log = getLogger("run-files")

/**
 * Which files on this computer the runs of a host may send. A host that gives
 * none of this is asked nothing and every file is refused.
 */
export interface HostRunFiles {
  /**
   * The repository folder of a workspace. What is inside it, or inside its git
   * checkout, is read without a question, by the rule of `apiweave run`.
   * Undefined: every file is asked about.
   */
  folder(workspaceId: string): string | undefined
  /**
   * Whether a run may read `files`, each an absolute path with links followed,
   * and send them to `destinations`. Failing is a no. So is a string, which the
   * run's error ends with: for a host that asks somewhere else than the run is
   * watched, and answers before the person has. `signal` aborts when the
   * run is cancelled, which is a no as well. A host that makes a person wait
   * calls `waiting` with words that say for what and where to answer; the run
   * shows them until this settles. Runs with the same
   * `startedTogether` belong to one answer: each of them asks.
   */
  ask(request: RunFilesQuestion, signal: AbortSignal, waiting: (words: string) => void): Promise<boolean | string>
}

/**
 * The scheduler's `allowFiles` for a host: its folder first, then its question.
 * A file in `dataDir` is the host's own, its key among them, and is never sent,
 * unless the run's own repository is checked out there and the file is its.
 */
export function hostRunFiles(runFiles: HostRunFiles | undefined, dataDir: string): NonNullable<SchedulerDeps["allowFiles"]> {
  return async (request, signal, waiting) => {
    if (runFiles === undefined || (await anyKept(dataDir, request.workspaceId, request.files))) return false
    const inFolder = await folderTest(runFiles, request.workspaceId)
    // Already the files that are read, with links followed: a second look could find another.
    const files = request.files.filter((file) => inFolder?.(file) !== true)
    return files.length === 0 || (!request.unattended && answer(() => runFiles.ask({ ...request, files }, signal, waiting), signal))
  }
}

/** What is read without a question. A folder that cannot be named or read allows nothing unasked. */
async function folderTest(runFiles: HostRunFiles, workspaceId: string, test = testFiles): Promise<((file: string) => boolean) | undefined> {
  try {
    const folder = runFiles.folder(workspaceId)
    return folder === undefined ? undefined : await test(folder, true, [])
  } catch {
    return undefined
  }
}

/**
 * The scheduler's `mayTellAbout` for a host whose browsers are elsewhere: only
 * of a path that lies in the repository folder, so that a run tells nothing
 * about what is anywhere else.
 */
export function hostMayTell(runFiles: HostRunFiles | undefined, dataDir: string): NonNullable<SchedulerDeps["mayTellAbout"]> {
  return async (workspaceId, file) => {
    if (runFiles === undefined || isNetworkPath(file)) return false
    // Judged by the closest thing on the way to it that is there.
    for (let at = path.resolve(file); at !== path.dirname(at); at = path.dirname(at)) {
      if ((await lstat(at).catch(() => undefined)) === undefined) continue
      // A link that leads nowhere may be aimed anywhere.
      const real = await realpath(at).catch(() => undefined)
      return real !== undefined && !(await anyKept(dataDir, workspaceId, [real])) && (await folderTest(runFiles, workspaceId, testFolders))?.(real) === true
    }
    return false
  }
}

/**
 * Whether one of `files` lies in `dataDir`, outside the checkout of the
 * workspace's repository, or cannot be judged. A folder is recognised by which
 * it is, not by how it is spelled: a filesystem may take two spellings for one.
 * A path to the network cannot be judged: looking at it signs in to the server
 * it names, and a server answers for its files as it likes. A hard link to a
 * file of the data folder, and a mount of a part of it, are not recognised; only
 * somebody with access to the computer can make one.
 */
async function anyKept(dataDir: string, workspaceId: string, files: readonly string[]): Promise<boolean> {
  const which = (at: string) => stat(at, { bigint: true }).then(({ dev, ino }) => `${dev}:${ino}`)
  const data = await which(dataDir)
  const own = await which(path.join(cloneRootOf(dataDir), workspaceId)).catch(() => "none")
  for (const file of files) {
    if (isNetworkPath(file)) return true
    for (let at = file; at !== path.dirname(at); at = path.dirname(at)) {
      const here = await which(at).catch(() => undefined)
      if (here === undefined || here === data) return true
      if (here === own) break
    }
  }
  return false
}

/** A yes only when `ask` says so before the run is cancelled; it may never answer. */
function answer(ask: () => Promise<boolean | string>, signal: AbortSignal): Promise<boolean | string> {
  if (signal.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const cancelled = (): void => resolve(false)
    signal.addEventListener("abort", cancelled, { once: true })
    void new Promise<boolean | string>((settle) => settle(ask()))
      .then(
        (allowed) => resolve(typeof allowed === "string" ? allowed : allowed === true),
        (error: unknown) => {
          log.warn("could not ask whether a run may read files", error)
          resolve(false)
        },
      )
      .finally(() => signal.removeEventListener("abort", cancelled))
  })
}
