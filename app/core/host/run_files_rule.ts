import { stat } from "node:fs/promises"
import path from "node:path"
import { testFiles } from "../cli/test_files"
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
   * and send them to `destinations`. Failing is a no. `signal` aborts when the
   * run is cancelled, which is a no as well. Runs with the same
   * `startedTogether` belong to one answer: each of them asks.
   */
  ask(request: RunFilesQuestion, signal: AbortSignal): Promise<boolean>
}

/**
 * The scheduler's `allowFiles` for a host: its folder first, then its question.
 * A file in `dataDir` is the host's own, its key among them, and is never sent,
 * unless the run's own repository is checked out there and the file is its.
 */
export function hostRunFiles(runFiles: HostRunFiles | undefined, dataDir: string): NonNullable<SchedulerDeps["allowFiles"]> {
  return async (request, signal) => {
    if (runFiles === undefined || (await anyKept(dataDir, request.workspaceId, request.files))) return false
    // A folder that cannot be named or read allows nothing unasked.
    const inFolder = await (async () => {
      const folder = runFiles.folder(request.workspaceId)
      return folder === undefined ? undefined : await testFiles(folder, true, [])
    })().catch(() => undefined)
    // Already the files that are read, with links followed: a second look could find another.
    const files = request.files.filter((file) => inFolder?.(file) !== true)
    return files.length === 0 || answer(() => runFiles.ask({ ...request, files }, signal), signal)
  }
}

/**
 * Whether one of `files` lies in `dataDir`, outside the checkout of the
 * workspace's repository or in that checkout's `.git`. A folder is recognised by
 * which it is, not by how it is spelled: a filesystem may take two spellings for
 * one. A path to the network is not looked at, which alone would reach out to it.
 */
async function anyKept(dataDir: string, workspaceId: string, files: readonly string[]): Promise<boolean> {
  const which = (at: string) => stat(at, { bigint: true }).then(({ dev, ino }) => `${dev}:${ino}`)
  const checkout = path.join(cloneRootOf(dataDir), workspaceId)
  const data = await which(dataDir)
  const [own, internals] = await Promise.all([checkout, path.join(checkout, ".git")].map((at) => which(at).catch(() => "none")))
  for (const file of files.filter((each) => !isNetworkPath(each))) {
    for (let at = file; at !== path.dirname(at); at = path.dirname(at)) {
      const here = await which(at).catch(() => undefined)
      if (here === data || here === internals) return true
      if (here === own) break
    }
  }
  return false
}

/** A yes only when `ask` says so before the run is cancelled; it may never answer. */
function answer(ask: () => Promise<boolean>, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const cancelled = (): void => resolve(false)
    signal.addEventListener("abort", cancelled, { once: true })
    void new Promise<boolean>((settle) => settle(ask()))
      .then(
        (allowed) => resolve(allowed === true),
        (error: unknown) => {
          log.warn("could not ask whether a run may read files", error)
          resolve(false)
        },
      )
      .finally(() => signal.removeEventListener("abort", cancelled))
  })
}
