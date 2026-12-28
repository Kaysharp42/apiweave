import { testFiles } from "../cli/test_files"
import { getLogger } from "../logging/logger"
import type { RunFilesQuestion, SchedulerDeps } from "../runner/scheduler"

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

/** The scheduler's `allowFiles` for a host: its folder first, then its question. */
export function hostRunFiles(runFiles: HostRunFiles | undefined): NonNullable<SchedulerDeps["allowFiles"]> {
  return async (request, signal) => {
    if (runFiles === undefined) return false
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
