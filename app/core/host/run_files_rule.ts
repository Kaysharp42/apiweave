import path from "node:path"
import { testFiles } from "../cli/test_files"
import { getLogger } from "../logging/logger"
import { realFile } from "../runner/run_files"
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
   * run is cancelled, which is a no as well.
   */
  ask(request: RunFilesQuestion, signal: AbortSignal): Promise<boolean>
}

/** The scheduler's `allowFiles` for a host: its folder first, then its question. */
export function hostRunFiles(runFiles: HostRunFiles | undefined): NonNullable<SchedulerDeps["allowFiles"]> {
  return async (request, signal) => {
    if (runFiles === undefined) return false
    const folder = runFiles.folder(request.workspaceId)
    // A folder that cannot be read allows nothing unasked.
    const inFolder = folder === undefined ? undefined : await testFiles(folder, true, []).catch(() => undefined)
    // A file that was not there at the first question is named as written: it is judged by where it leads, too.
    const real = await Promise.all(request.files.map((file) => realFile(file).catch(() => path.resolve(file))))
    const files = real.filter((file) => inFolder?.(file) !== true)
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
