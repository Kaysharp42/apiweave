/**
 * Asking the window to save its unsaved canvas edits, kept free of Electron so
 * it can be tested: an agent is about to switch a workspace's branch, and an
 * edit still only on the canvas would be saved onto the other one.
 */

/** The window's side of the question, as main sees it. */
export interface EditsSettleTarget {
  /** False once there is no window or its page is gone: nothing is unsaved. */
  readonly alive: () => boolean
  readonly request: (requestId: number, workspaceId: string) => void
  /** Subscribes to the window's answers; returns the unsubscribe. */
  readonly listen: (reply: (requestId: number, saved: boolean) => void) => () => void
  /** The switch is over, however it went: the window may save again. */
  readonly ended: (workspaceId: string) => void
}

export const EDITS_SETTLE_TIMEOUT_MS = 5000

let requests = 0

/**
 * Ask, run `work`, and then tell the window it is over. `saved` is true when
 * nothing is left unsaved; a window that does not answer in time counts as
 * unsaved. The window holds its saves from its answer until it is told.
 */
export async function withEditsSettled<T>(
  target: EditsSettleTarget,
  workspaceId: string,
  work: (saved: boolean) => Promise<T>,
  timeoutMs: number = EDITS_SETTLE_TIMEOUT_MS,
): Promise<T> {
  const asked = target.alive()
  try {
    return await work(await askWindowToSettle(target, workspaceId, timeoutMs))
  } finally {
    if (asked && target.alive()) target.ended(workspaceId)
  }
}

function askWindowToSettle(
  target: EditsSettleTarget,
  workspaceId: string,
  timeoutMs: number,
): Promise<boolean> {
  if (!target.alive()) return Promise.resolve(true)
  const requestId = ++requests
  return new Promise((resolve) => {
    const finish = (saved: boolean): void => {
      clearTimeout(timer)
      unsubscribe()
      resolve(saved)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    const unsubscribe = target.listen((answered, saved) => {
      if (answered === requestId) finish(saved)
    })
    target.request(requestId, workspaceId)
  })
}
